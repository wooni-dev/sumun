// [NET-5b] SCM 질의 차례와 기록 흐름(가짜 SCM) — 사례 docs/ai/net5b-cases.md S12~S18·S21·S24. 결정 D-S3·D-S4·D-S5·D-S8.
// 판정·자기 시험·오류는 바꿔 넣을 수 있는 가짜 ScmOs로 넣는다 — 실제 SCM의 자기 시험 결과에 기대는 거부 단언 0(S21).
use std::sync::{Arc, Mutex};
use std::time::Instant;
use sumun::core::key_acl::Probe;
use sumun::core::service::SERVICE_NAME;
use sumun::core::svc_acl::{
    judge_service, probe_with, ScmOs, SvcChecked, CODE_SVC_UNSAFE, CODE_SVC_UNVERIFIED, ERROR_IMPERSONATING, FIRST_CAP, MAX_SD, PROBE_BITS, SD_TRIES,
};
use sumun::core::svc_plan::service_sddl;
use sumun::core::trace_record::{encode_value, Record, StartOutcome, StopResult, Store, Tracer, Value, CODE_KEY_UNSAFE, REG_MULTI_SZ};

const READ_CONTROL: u32 = 0x2_0000;
const MAXIMUM_ALLOWED: u32 = 0x200_0000;
const A: &str = "sumun-collector-1234-0a1b2c3d";
const B: &str = "sumun-collector-77-ffffffff";

fn plan() -> String {
    format!("O:SYG:SY{}", service_sddl())
}

#[derive(Default)]
struct Log {
    impersonating_calls: usize,
    connects: usize,
    opens: Vec<(String, u32)>,
    queries: Vec<u32>,
    open_handles: i64,
    closes: usize,
    handles_made: usize,
}

#[derive(Clone)]
struct Conf {
    imp: bool,
    connect_err: Option<u32>,
    open_rc_err: Option<u32>,
    /// 차례대로 돌려줄 질의 결과(마지막 것을 되풀이)
    query: Vec<Result<String, (u32, u32)>>,
    /// 자기 시험에서 열리는 비트
    grant: u32,
}

impl Conf {
    fn good() -> Conf {
        Conf { imp: false, connect_err: None, open_rc_err: None, query: vec![Ok(plan())], grant: 0x4 | READ_CONTROL }
    }
}

#[derive(Clone)]
struct FakeScm {
    log: Arc<Mutex<Log>>,
    conf: Arc<Mutex<Conf>>,
    qi: Arc<Mutex<usize>>,
}

impl FakeScm {
    fn new(c: Conf) -> FakeScm {
        FakeScm { log: Arc::new(Mutex::new(Log::default())), conf: Arc::new(Mutex::new(c)), qi: Arc::new(Mutex::new(0)) }
    }
    fn set(&self, c: Conf) {
        *self.conf.lock().unwrap() = c;
        *self.qi.lock().unwrap() = 0;
    }
    fn handle(&self) -> usize {
        let mut l = self.log.lock().unwrap();
        l.open_handles += 1;
        l.handles_made += 1;
        l.handles_made
    }
}

impl ScmOs for FakeScm {
    fn impersonating(&mut self) -> bool {
        self.log.lock().unwrap().impersonating_calls += 1;
        self.conf.lock().unwrap().imp
    }
    fn connect(&mut self) -> Result<usize, u32> {
        self.log.lock().unwrap().connects += 1;
        if let Some(e) = self.conf.lock().unwrap().connect_err {
            return Err(e);
        }
        Ok(self.handle())
    }
    fn open(&mut self, _scm: usize, name: &str, access: u32) -> Result<usize, u32> {
        self.log.lock().unwrap().opens.push((name.to_string(), access));
        let c = self.conf.lock().unwrap().clone();
        if access & MAXIMUM_ALLOWED != 0 {
            return Ok(self.handle()); // 늘 열림(K6) — 판단 근거로 쓰면 안 됨
        }
        // READ_CONTROL(SD 읽기 열기)는 open_rc_err가 없으면 늘 열림
        if access == READ_CONTROL {
            if let Some(e) = c.open_rc_err {
                return Err(e);
            }
            return Ok(self.handle());
        }
        if c.grant & access == access {
            Ok(self.handle())
        } else {
            Err(5)
        }
    }
    fn query(&mut self, _svc: usize, cap: u32) -> Result<String, (u32, u32)> {
        self.log.lock().unwrap().queries.push(cap);
        let c = self.conf.lock().unwrap().clone();
        let mut i = self.qi.lock().unwrap();
        let r = c.query[(*i).min(c.query.len() - 1)].clone();
        *i += 1;
        r
    }
    fn close(&mut self, _h: usize) {
        let mut l = self.log.lock().unwrap();
        l.open_handles -= 1;
        l.closes += 1;
    }
}

#[derive(Clone)]
struct StoreLog {
    reads: Arc<Mutex<usize>>,
    writes: Arc<Mutex<usize>>,
    checks: Arc<Mutex<usize>>,
    check_result: Arc<Mutex<Result<(), u32>>>,
    value: Arc<Mutex<Option<Value>>>,
}
struct FakeStore(StoreLog);
impl Store for FakeStore {
    fn read(&mut self) -> Result<Value, u32> {
        *self.0.reads.lock().unwrap() += 1;
        Ok(self.0.value.lock().unwrap().clone().unwrap_or(Value::Missing))
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), u32> {
        *self.0.writes.lock().unwrap() += 1;
        *self.0.value.lock().unwrap() = Some(Value::Data(REG_MULTI_SZ, bytes.to_vec()));
        Ok(())
    }
    fn check(&mut self) -> Result<(), u32> {
        *self.0.checks.lock().unwrap() += 1;
        *self.0.check_result.lock().unwrap()
    }
}
fn store_with(v: Value) -> StoreLog {
    StoreLog {
        reads: Arc::new(Mutex::new(0)),
        writes: Arc::new(Mutex::new(0)),
        checks: Arc::new(Mutex::new(0)),
        check_result: Arc::new(Mutex::new(Ok(()))),
        value: Arc::new(Mutex::new(Some(v))),
    }
}

#[derive(Default)]
struct FakeTracer {
    stops: Vec<String>,
}
impl Tracer for FakeTracer {
    fn stop(&mut self, name: &str) -> StopResult {
        self.stops.push(name.to_string());
        StopResult::Stopped
    }
}

fn record(scm: &FakeScm, st: &StoreLog) -> Record {
    Record::new(Box::new(SvcChecked::new(Box::new(scm.clone()), Box::new(FakeStore(st.clone())))), false)
}

fn balanced(scm: &FakeScm, why: &str) {
    let l = scm.log.lock().unwrap();
    assert_eq!(l.open_handles, 0, "S18 연 핸들 = 닫은 핸들({why}) — 만든 {} 닫은 {}", l.handles_made, l.closes);
}

#[test]
fn s12_unreadable_paths_are_unverified_and_start_nothing() {
    let mut cases: Vec<(&str, Conf)> = Vec::new();
    let g = Conf::good();
    cases.push(("SCM 연결 실패", Conf { connect_err: Some(1722), ..g.clone() }));
    for e in [1060u32, 5, 1072, 123, 1115] {
        cases.push((Box::leak(format!("열기 {e}").into_boxed_str()), Conf { open_rc_err: Some(e), ..g.clone() }));
    }
    cases.push(("122 되풀이", Conf { query: vec![Err((122, 8_000))], ..g.clone() }));
    cases.push(("요구 크기가 상한 넘음", Conf { query: vec![Err((122, MAX_SD + 1))], ..g.clone() }));
    cases.push(("글자 변환 실패", Conf { query: vec![Err((1305, 0))], ..g.clone() }));
    cases.push(("질의 거부", Conf { query: vec![Err((5, 0))], ..g.clone() }));
    for (why, c) in cases {
        let scm = FakeScm::new(c);
        let p = probe_with(&mut scm.clone(), SERVICE_NAME);
        assert_eq!(judge_service(&p), Err(CODE_SVC_UNVERIFIED), "{why}: {p:?}");
        balanced(&scm, why);
        let nq = scm.log.lock().unwrap().queries.len();
        assert!(nq <= SD_TRIES, "{why}: 질의 {nq}번(상한 {SD_TRIES})");

        let st = store_with(Value::Data(REG_MULTI_SZ, encode_value(&[A.to_string()])));
        let mut r = record(&scm, &st);
        let mut t = FakeTracer::default();
        assert_eq!(r.load(), Err(CODE_SVC_UNVERIFIED), "{why}: 서비스 시작 정리");
        let mut made = 0;
        assert_eq!(r.start(&mut t, B, &mut || { made += 1; StartOutcome::Started }), Err(CODE_SVC_UNVERIFIED), "{why}: 앱 연결");
        assert_eq!((made, t.stops.len(), *st.writes.lock().unwrap(), *st.reads.lock().unwrap()), (0, 0, 0, 0), "{why}: 세션·STOP·쓰기·읽기 0");
        balanced(&scm, why);
    }
    // 122 한 번 뒤 요구 크기로 다시 → 읽힘
    let scm = FakeScm::new(Conf { query: vec![Err((122, 8_000)), Ok(plan())], ..Conf::good() });
    let p = probe_with(&mut scm.clone(), SERVICE_NAME);
    assert!(matches!(p, Probe::Seen { .. }), "122 뒤 다시 읽음: {p:?}");
    assert_eq!(scm.log.lock().unwrap().queries, vec![FIRST_CAP, 8_000], "요구 크기로 다시 물음");
    // 긍정 전제: 계획 SD + LC·RC → 세션 시작 1번
    let scm = FakeScm::new(Conf::good());
    let st = store_with(Value::Missing);
    let mut r = record(&scm, &st);
    let mut made = 0;
    assert_eq!(r.start(&mut FakeTracer::default(), B, &mut || { made += 1; StartOutcome::Started }), Ok(()));
    assert_eq!(made, 1, "긍정 전제: 시작 1번");
    balanced(&scm, "긍정 전제");
}

#[test]
fn s13_parse_and_self_test_both_must_pass_without_maximum_allowed() {
    for bit in [0x2u32, 0x10, 0x20, 0x40, 0x100, 0x1_0000, 0x4_0000, 0x8_0000] {
        let scm = FakeScm::new(Conf { grant: 0x4 | READ_CONTROL | bit, ..Conf::good() });
        let p = probe_with(&mut scm.clone(), SERVICE_NAME);
        assert_eq!(judge_service(&p), Err(CODE_SVC_UNSAFE), "해석 허용 + 자기 시험 {bit:#x} 열림: {p:?}");
        balanced(&scm, "자기 시험");
    }
    let scm = FakeScm::new(Conf { query: vec![Ok(format!("{}(A;;DC;;;IU)", plan()))], ..Conf::good() });
    assert_eq!(judge_service(&probe_with(&mut scm.clone(), SERVICE_NAME)), Err(CODE_SVC_UNSAFE), "해석 거부 + 자기 시험 깨끗");

    let scm = FakeScm::new(Conf::good());
    let p = probe_with(&mut scm.clone(), SERVICE_NAME);
    assert_eq!(p, Probe::Seen { sddl: plan(), granted: 0x4 | READ_CONTROL }, "긍정 전제: 받은 권한 = 열린 비트의 합");
    assert_eq!(judge_service(&p), Ok(()));
    let l = scm.log.lock().unwrap();
    assert!(l.opens.iter().all(|(_, a)| a & MAXIMUM_ALLOWED == 0), "MAXIMUM_ALLOWED로 열지 않음: {:?}", l.opens);
    for bit in PROBE_BITS {
        assert!(l.opens.iter().any(|(_, a)| *a == bit), "비트 {bit:#x}를 하나로 열어 봄");
    }
    assert!(l.opens.len() <= 1 + PROBE_BITS.len(), "S24 열기 횟수 상한: {}", l.opens.len());
}

#[test]
fn s14_every_path_blocked_and_order_fixed() {
    let bad = Conf { query: vec![Ok(format!("{}(A;;DC;;;IU)", plan()))], ..Conf::good() };
    // 믿을 수 없는 값(읽었다면 D-R1 덮어쓰기가 일어날 판)
    let st = store_with(Value::Data(1, b"junk".to_vec()));
    let scm = FakeScm::new(bad.clone());
    let mut r = record(&scm, &st);
    let mut t = FakeTracer::default();
    assert_eq!(r.load(), Err(CODE_SVC_UNSAFE), "ⓐ 서비스 시작 정리");
    let mut made = 0;
    for i in 0..3 {
        assert_eq!(r.start(&mut t, B, &mut || { made += 1; StartOutcome::Started }), Err(CODE_SVC_UNSAFE), "ⓑⓒ 앱 연결 {i}");
    }
    assert_eq!((made, t.stops.len(), *st.writes.lock().unwrap(), *st.reads.lock().unwrap()), (0, 0, 0, 0), "세션·STOP·쓰기·읽기 0");
    assert_eq!(*st.checks.lock().unwrap(), 0, "SD 확인이 키 확인 앞");

    // 키·SD 둘 다 틀림 → 늘 SD 번호(차례 고정)
    for _ in 0..10 {
        let st = store_with(Value::Missing);
        *st.check_result.lock().unwrap() = Err(CODE_KEY_UNSAFE);
        let mut r = record(&FakeScm::new(bad.clone()), &st);
        assert_eq!(r.start(&mut FakeTracer::default(), B, &mut || StartOutcome::Started), Err(CODE_SVC_UNSAFE));
    }
    // SD 허용 + 키 틀림 → 키 번호(키 확인도 지남)
    let st = store_with(Value::Missing);
    *st.check_result.lock().unwrap() = Err(CODE_KEY_UNSAFE);
    let mut r = record(&FakeScm::new(Conf::good()), &st);
    assert_eq!(r.start(&mut FakeTracer::default(), B, &mut || StartOutcome::Started), Err(CODE_KEY_UNSAFE), "SD 뒤 키 확인");

    // 긍정 전제: 둘 다 허용 → 기록된 이름 STOP 1번, 시작 1번
    let st = store_with(Value::Data(REG_MULTI_SZ, encode_value(&[A.to_string()])));
    let scm = FakeScm::new(Conf::good());
    let mut r = record(&scm, &st);
    let mut t = FakeTracer::default();
    assert_eq!(r.load(), Ok(()));
    r.cleanup(&mut t, &|| false);
    let mut made = 0;
    assert_eq!(r.start(&mut t, B, &mut || { made += 1; StartOutcome::Started }), Ok(()));
    assert_eq!((t.stops.clone(), made), (vec![A.to_string()], 1), "긍정 전제");
}

#[test]
fn s15_rechecked_every_session_and_recovers() {
    let bad = Conf { query: vec![Ok(format!("{}(A;;WD;;;IU)", plan()))], ..Conf::good() };
    let scm = FakeScm::new(bad.clone());
    let st = store_with(Value::Missing);
    let mut r = record(&scm, &st);
    let mut t = FakeTracer::default();
    let mut made = 0;
    assert_eq!(r.start(&mut t, A, &mut || { made += 1; StartOutcome::Started }), Err(CODE_SVC_UNSAFE));
    scm.set(Conf::good());
    assert_eq!(r.start(&mut t, A, &mut || { made += 1; StartOutcome::Started }), Ok(()), "관리자가 고친 뒤 다음 연결에서 회복");
    r.end(&mut t, A);
    scm.set(bad);
    assert_eq!(r.start(&mut t, B, &mut || { made += 1; StartOutcome::Started }), Err(CODE_SVC_UNSAFE), "나중에 넓혀지면 다음 연결에서 막힘");
    assert_eq!(made, 1);
    assert!(scm.log.lock().unwrap().connects <= 3 + 1, "판정 호출 수 ≤ 시작 시도 + 1");
}

#[test]
fn s16_impersonating_thread_makes_no_scm_calls() {
    let scm = FakeScm::new(Conf { imp: true, ..Conf::good() });
    let p = probe_with(&mut scm.clone(), SERVICE_NAME);
    assert_eq!(p, Probe::Unreadable(ERROR_IMPERSONATING));
    assert_eq!(judge_service(&p), Err(CODE_SVC_UNVERIFIED));
    let l = scm.log.lock().unwrap();
    assert_eq!((l.connects, l.opens.len(), l.queries.len()), (0, 0, 0), "흉내 중 SCM 호출 0");
    assert!(l.impersonating_calls >= 1, "긍정 전제: 흉내 여부를 물음");
}

#[test]
fn s17_s19_store_asks_only_its_own_service_name() {
    let scm = FakeScm::new(Conf::good());
    let st = store_with(Value::Missing);
    let mut r = record(&scm, &st);
    assert_eq!(r.load(), Ok(()));
    let l = scm.log.lock().unwrap();
    assert!(!l.opens.is_empty(), "긍정 전제: 서비스를 열어 봄");
    assert!(l.opens.iter().all(|(n, _)| n == SERVICE_NAME), "묻는 이름 = {SERVICE_NAME}: {:?}", l.opens);
    assert_eq!(l.opens[0].1, READ_CONTROL, "첫 열기는 READ_CONTROL(SD 읽기)");
}

#[test]
fn s18_many_sessions_bounded_calls_and_balanced_handles() {
    let scm = FakeScm::new(Conf::good());
    let st = store_with(Value::Missing);
    let mut r = record(&scm, &st);
    let mut t = FakeTracer::default();
    for i in 0..200 {
        let name = format!("sumun-collector-1-{i:08x}");
        assert_eq!(r.start(&mut t, &name, &mut || StartOutcome::Started), Ok(()));
        r.end(&mut t, &name);
    }
    {
        let l = scm.log.lock().unwrap();
        assert!(l.connects >= 200 && l.connects <= 201, "판정 호출 수 ≤ 시작 시도 + 1 (그리고 매번 — D-S4): {}", l.connects);
    }
    balanced(&scm, "200번");
    // 단계마다 실패를 넣은 판도 닫힘
    for c in [
        Conf { open_rc_err: Some(5), ..Conf::good() },
        Conf { query: vec![Err((5, 0))], ..Conf::good() },
        Conf { query: vec![Err((122, 9_000))], ..Conf::good() },
        Conf { grant: 0x4 | READ_CONTROL | 0x2, ..Conf::good() },
    ] {
        let s = FakeScm::new(c);
        let _ = probe_with(&mut s.clone(), SERVICE_NAME);
        balanced(&s, "실패 단계");
        assert!(s.log.lock().unwrap().connects == 1, "긍정 전제: 연결을 함");
    }
    let s = FakeScm::new(Conf::good());
    let t0 = Instant::now();
    let p = probe_with(&mut s.clone(), SERVICE_NAME);
    let _ = judge_service(&p);
    assert!(t0.elapsed().as_millis() < 100, "판정 한 번 100ms 안");
}
