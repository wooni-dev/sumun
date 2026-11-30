// [NET-3e] 지난 ETW 세션 이름 기록(사례 docs/ai/net3e-cases.md R3·R5~R15·R17·R19, net3c-cases C8·C14~C17·C19·C25, net3b-cases B16·B20·B22).
// 기록 해석·차례는 가짜 저장소·가짜 세션 제어기로, 실제 레지스트리 읽기·쓰기는 HKCU 시험 키로 본다(HKLM은 건드리지 않음 — R19).
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::reg_store::RegStore;
use sumun::core::service::{run, Running, ServiceEnv, Status, StopSignal, TokenFacts};
use sumun::core::trace_record::{
    encode_value, is_session_name, parse_value, MemStore, Record, StartOutcome, StopResult, Store, Tracer, Value, CODE_FULL, CODE_UNREADABLE, CODE_UNWRITABLE,
    MAX_BYTES, MAX_NAMES, REG_MULTI_SZ,
};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_ALL_ACCESS, KEY_QUERY_VALUE, REG_OPTION_NON_VOLATILE,
};

const A: &str = "sumun-collector-1234-0a1b2c3d";
const B: &str = "sumun-collector-77-ffffffff";
const C: &str = "sumun-collector-4294967295-00000000";
const DBG: &str = "sumun-collector-dbg-1234-0a1b2c3d";

fn v(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

// REG_MULTI_SZ 바이트(정한 모양): 이름마다 UTF-16 + NUL, 끝에 NUL 하나 더
fn ms(names: &[&str]) -> Vec<u8> {
    let mut u: Vec<u16> = Vec::new();
    for n in names {
        u.extend(n.encode_utf16());
        u.push(0);
    }
    u.push(0);
    u.iter().flat_map(|c| c.to_le_bytes()).collect()
}

fn raw(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|c| c.to_le_bytes()).collect()
}

#[test]
fn r1_session_name_shape() {
    for ok in [A, B, C, "sumun-collector-1-00000001"] {
        assert!(is_session_name(ok, false), "릴리스 이름(긍정 전제): {ok}");
    }
    assert!(is_session_name(DBG, true), "디버그 이름(긍정 전제)");
    let bad = [
        DBG,
        "EventLog-System",
        "NT Kernel Logger",
        "Circular Kernel Context Logger",
        "DiagLog",
        "SUMUN-COLLECTOR-1234-0A1B2C3D",
        "sumun-collector-1234-0A1B2C3D",
        "sumun-collector-x-0a1b2c3d",
        "sumun-collector-01234-0a1b2c3d",
        "sumun-collector-12345678901-0a1b2c3d",
        "sumun-collector-+12-0a1b2c3d",
        "sumun-collector--0a1b2c3d",
        "sumun-collector-1234-0a1b2c3",
        "sumun-collector-1234-0a1b2c3d4",
        " sumun-collector-1234-0a1b2c3d",
        "sumun-collector-1234-0a1b2c3d ",
        "sumun-collector-1234-0a1b2c3d\t",
        "sumun-collector-1234-0a1b2c3d\0EventLog-System",
        "sumun-collector-%X%-0a1b2c3d",
        "",
    ];
    for b in bad {
        assert!(!is_session_name(b, false), "릴리스에서 거부: {b:?}");
    }
    assert!(!is_session_name(A, true), "디버그는 릴리스 이름을 멈추지 않음(B22)");
}

#[test]
fn r2_parse_value_shape_type_and_limits() {
    assert_eq!(parse_value(REG_MULTI_SZ, &ms(&[A, B]), false), Ok(v(&[A, B])), "긍정 전제");
    for empty in [vec![], vec![0u8, 0], vec![0u8, 0, 0, 0]] {
        assert_eq!(parse_value(REG_MULTI_SZ, &empty, false), Ok(vec![]), "빈 목록은 정상: {empty:?}");
    }
    assert_eq!(parse_value(REG_MULTI_SZ, &ms(&[A, A]), false), Ok(v(&[A])), "같은 이름은 하나로");
    // 형이 다르면 값 전체를 믿지 않음(R6)
    for ty in [0u32, 1, 2, 3, 4, 6, 11, 0x1234] {
        assert!(parse_value(ty, &ms(&[A]), false).is_err(), "형 {ty}");
    }
    let mut odd = ms(&[A]);
    odd.push(0);
    let mut no_end = ms(&[A]);
    no_end.truncate(no_end.len() - 2);
    let mut cut = ms(&[A]);
    cut.truncate(cut.len() - 6);
    let mut middle_empty = raw(A);
    middle_empty.extend([0, 0, 0, 0]);
    middle_empty.extend(raw("EventLog-System"));
    middle_empty.extend([0, 0, 0, 0]);
    let bad: Vec<(&str, Vec<u8>)> = vec![
        ("홀수 길이", odd),
        ("끝 NUL 둘 없음", no_end),
        ("마지막 이름 중간에서 끊김", cut),
        ("중간 빈 글자 뒤 남의 세션(R7)", middle_empty),
        ("목록 안 남의 이름 하나(값 전체를 믿지 않음)", ms(&[A, "EventLog-System"])),
        ("디버그 이름 섞임", ms(&[A, DBG])),
        ("펼침 글자", ms(&["sumun-collector-%X%-0a1b2c3d"])),
        ("2바이트 NUL 하나 뒤 글자", { let mut x = vec![0u8, 0]; x.extend(ms(&[A])); x }),
    ];
    for (tag, b) in bad {
        assert!(parse_value(REG_MULTI_SZ, &b, false).is_err(), "{tag}");
    }
    // 이름 수 상한(D-C6)
    let names16: Vec<String> = (1..=MAX_NAMES).map(|i| format!("sumun-collector-{i}-0000000{:x}", i % 16)).collect();
    let r16: Vec<&str> = names16.iter().map(|s| s.as_str()).collect();
    assert_eq!(parse_value(REG_MULTI_SZ, &ms(&r16), false).map(|x| x.len()), Ok(MAX_NAMES), "16개는 받음(긍정 전제)");
    let names17: Vec<String> = (1..=MAX_NAMES + 1).map(|i| format!("sumun-collector-{i}-0000000{:x}", i % 16)).collect();
    let r17: Vec<&str> = names17.iter().map(|s| s.as_str()).collect();
    assert!(parse_value(REG_MULTI_SZ, &ms(&r17), false).is_err(), "17개 이상은 수집기가 쓴 적 없는 값");
    // 크기 상한(R8)
    let mut big = ms(&[A]);
    big.truncate(big.len() - 2);
    while big.len() <= MAX_BYTES {
        big.extend([0, 0]);
    }
    assert!(parse_value(REG_MULTI_SZ, &big, false).is_err(), "상한을 넘는 크기");
    // 디버그 기록은 디버그 이름만
    assert_eq!(parse_value(REG_MULTI_SZ, &ms(&[DBG]), true), Ok(v(&[DBG])));
    assert!(parse_value(REG_MULTI_SZ, &ms(&[A]), true).is_err());
}

#[test]
fn r3_encode_round_trip() {
    for names in [v(&[]), v(&[A]), v(&[A, B, C])] {
        let bytes = encode_value(&names);
        assert!(!bytes.is_empty() && bytes.len() % 2 == 0, "모양: {bytes:?}");
        assert_eq!(parse_value(REG_MULTI_SZ, &bytes, false), Ok(names.clone()));
    }
    assert_eq!(encode_value(&v(&[A])), ms(&[A]), "정한 모양 그대로");
}

// 가짜 저장소: 밖에서 내용·쓰기 수를 보고 실패를 넣는다
#[derive(Default)]
struct St {
    value: Option<(u32, Vec<u8>)>,
    too_big: bool,
    read_err: Option<u32>,
    write_err: Option<u32>,
    writes: usize,
}

#[derive(Clone, Default)]
struct Fake(Arc<Mutex<St>>);

impl Fake {
    fn with(names: &[&str]) -> Fake {
        let f = Fake::default();
        f.0.lock().unwrap().value = Some((REG_MULTI_SZ, ms(names)));
        f
    }
    fn names(&self) -> Vec<String> {
        match &self.0.lock().unwrap().value {
            Some((7, b)) => parse_value(7, b, false).unwrap_or_else(|_| vec!["<망가짐>".to_string()]),
            Some(_) => vec!["<형 다름>".to_string()],
            None => vec![],
        }
    }
    fn writes(&self) -> usize {
        self.0.lock().unwrap().writes
    }
}

impl Store for Fake {
    fn read(&mut self) -> Result<Value, u32> {
        let s = self.0.lock().unwrap();
        if let Some(e) = s.read_err {
            return Err(e);
        }
        if s.too_big {
            return Ok(Value::TooBig);
        }
        Ok(match &s.value {
            None => Value::Missing,
            Some((t, b)) => Value::Data(*t, b.clone()),
        })
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), u32> {
        let mut s = self.0.lock().unwrap();
        if let Some(e) = s.write_err {
            return Err(e);
        }
        s.writes += 1;
        s.value = Some((REG_MULTI_SZ, bytes.to_vec()));
        s.too_big = false;
        Ok(())
    }
}

// 가짜 세션 제어기: 이름마다 멈춤 결과, 부른 이름 기록
#[derive(Default)]
struct Tr {
    result: std::collections::HashMap<String, StopResult>,
    calls: Vec<String>,
}

impl Tracer for Tr {
    fn stop(&mut self, name: &str) -> StopResult {
        self.calls.push(name.to_string());
        *self.result.get(name).unwrap_or(&StopResult::Stopped)
    }
}

fn rec(f: &Fake) -> Record {
    Record::new(Box::new(f.clone()), false)
}

#[test]
fn r4_load_unreadable_vs_untrusted() {
    // 읽지 못함(R9): 덮어쓰지 않음
    for code in [2u32, 5, 1018, 1] {
        let f = Fake::with(&[A]);
        f.0.lock().unwrap().read_err = Some(code);
        let mut r = rec(&f);
        assert_eq!(r.load(), Err(CODE_UNREADABLE), "읽기 오류 {code}");
        assert!(!r.is_loaded());
        assert_eq!(f.writes(), 0, "읽기 오류 {code}: 쓰기 0(진짜 이름을 지우지 않음)");
        assert_eq!(f.names(), v(&[A]));
    }
    // 값 없음 = 빈 목록(첫 시작)
    let f = Fake::default();
    let mut r = rec(&f);
    assert_eq!(r.load(), Ok(()));
    assert!(r.is_loaded() && r.names().is_empty());
    assert_eq!(f.writes(), 0);
    // 믿을 수 없는 값(D-R1 (가)): 빈 목록으로 덮어쓰고 계속
    type Setup = fn(&mut St);
    let cases: [(&str, Setup); 3] = [
        ("형 다름", |s| s.value = Some((1, ms(&[A])))),
        ("남의 이름", |s| s.value = Some((7, ms(&["EventLog-System"])))),
        ("너무 큼", |s| s.too_big = true),
    ];
    for (tag, setup) in cases {
        let f = Fake::default();
        setup(&mut f.0.lock().unwrap());
        let mut r = rec(&f);
        assert_eq!(r.load(), Ok(()), "{tag}");
        assert!(r.names().is_empty(), "{tag}");
        assert_eq!((f.writes(), f.names()), (1, vec![]), "{tag}: 빈 목록으로 한 번 덮어씀");
    }
    let f = Fake::default();
    {
        let mut s = f.0.lock().unwrap();
        s.value = Some((7, ms(&["EventLog-System"])));
        s.write_err = Some(5);
    }
    assert_eq!(rec(&f).load(), Err(CODE_UNWRITABLE), "덮어쓰기 실패");
    // 올바른 값은 그대로
    let f = Fake::with(&[A, B]);
    let mut r = rec(&f);
    assert_eq!(r.load(), Ok(()));
    assert_eq!(r.names(), &v(&[A, B])[..]);
    assert_eq!(f.writes(), 0);
}

#[test]
fn r5_cleanup_stops_only_recorded_names() {
    let f = Fake::with(&[A, B, C]);
    let mut r = rec(&f);
    r.load().unwrap();
    let mut t = Tr::default();
    t.result.insert(A.into(), StopResult::Stopped);
    t.result.insert(B.into(), StopResult::Gone);
    t.result.insert(C.into(), StopResult::Failed(5));
    r.cleanup(&mut t, &|| false);
    assert_eq!(t.calls, v(&[A, B, C]), "기록된 이름만, 한 번씩(C17)");
    assert_eq!(r.names(), &v(&[C])[..], "멈춤 실패는 남음(C8·R14)");
    assert_eq!(f.names(), v(&[C]));
    assert_eq!(f.writes(), 2, "빠질 때마다 값 하나 쓰기");
    // 멈춤 요청이 오면 남은 이름은 시도하지 않고 기록에 둠(R15)
    let f = Fake::with(&[A, B, C]);
    let mut r = rec(&f);
    r.load().unwrap();
    let mut t = Tr::default();
    let n = std::cell::Cell::new(0);
    r.cleanup(&mut t, &|| {
        n.set(n.get() + 1);
        n.get() > 1
    });
    assert_eq!(t.calls, v(&[A]));
    assert_eq!(f.names(), v(&[B, C]));
    // 빼기 쓰기가 실패해도 패닉 0, 이름은 메모리에 남음(R14)
    let f = Fake::with(&[A]);
    let mut r = rec(&f);
    r.load().unwrap();
    f.0.lock().unwrap().write_err = Some(1018);
    r.cleanup(&mut Tr::default(), &|| false);
    assert_eq!(f.names(), v(&[A]), "기록에 남음 — 다음 시작에서 다시");
}

#[test]
fn r6_start_writes_name_before_session_and_handles_failures() {
    // ⓐ 세션을 만드는 순간 기록에 이름이 이미 있음(R11)
    let f = Fake::default();
    let mut r = rec(&f);
    let seen = std::cell::RefCell::new(Vec::new());
    let mut calls = 0;
    let got = r.start(&mut Tr::default(), A, &mut || {
        calls += 1;
        *seen.borrow_mut() = f.names();
        StartOutcome::Started
    });
    assert_eq!(got, Ok(()));
    assert_eq!(calls, 1);
    assert_eq!(*seen.borrow(), v(&[A]), "세션 시작 전에 이름이 기록됨");
    assert_eq!(r.names(), &v(&[A])[..]);
    let mut t = Tr::default();
    r.end(&mut t, A);
    assert_eq!((t.calls.clone(), f.names()), (v(&[A]), vec![]), "멈춘 뒤 빠짐");
    // ⓑ 기록 쓰기 실패 → 세션 시작 0(D-C5)
    let f = Fake::default();
    let mut r = rec(&f);
    f.0.lock().unwrap().write_err = Some(5);
    let mut calls = 0;
    assert_eq!(r.start(&mut Tr::default(), A, &mut || { calls += 1; StartOutcome::Started }), Err(CODE_UNWRITABLE));
    assert_eq!(calls, 0);
    assert!(r.names().is_empty());
    // R13: 183(남의 세션)·그 밖 StartTrace 실패 → 멈춤 0, 기록에서 빠짐
    for code in [183u32, 5, 87] {
        let f = Fake::default();
        let mut r = rec(&f);
        let mut t = Tr::default();
        assert_eq!(r.start(&mut t, A, &mut || StartOutcome::NotCreated(code)), Err(code));
        assert!(t.calls.is_empty(), "{code}: 만들지 못한 이름은 멈추지 않음");
        assert_eq!(f.names(), Vec::<String>::new(), "{code}: 기록에서 빠짐");
    }
    // 만든 뒤 실패 → 멈춤 1번, 결과대로
    let f = Fake::default();
    let mut r = rec(&f);
    let mut t = Tr::default();
    assert_eq!(r.start(&mut t, A, &mut || StartOutcome::CreatedThenFailed(87)), Err(87));
    assert_eq!((t.calls.clone(), f.names()), (v(&[A]), vec![]));
    let f = Fake::default();
    let mut r = rec(&f);
    let mut t = Tr::default();
    t.result.insert(A.into(), StopResult::Failed(5));
    assert_eq!(r.start(&mut t, A, &mut || StartOutcome::CreatedThenFailed(87)), Err(87));
    assert_eq!(f.names(), v(&[A]), "멈추지 못한 우리 세션은 기록에 남음(다음 정리 대상)");
    // end: 멈춤 실패면 남음
    let f = Fake::default();
    let mut r = rec(&f);
    r.start(&mut Tr::default(), A, &mut || StartOutcome::Started).unwrap();
    let mut t = Tr::default();
    t.result.insert(A.into(), StopResult::Failed(5));
    r.end(&mut t, A);
    assert_eq!(f.names(), v(&[A]));
}

#[test]
fn r7_start_reloads_and_cleans_leftovers_first() {
    let f = Fake::with(&[B]);
    f.0.lock().unwrap().read_err = Some(5);
    let mut r = rec(&f);
    let mut calls = 0;
    assert_eq!(r.start(&mut Tr::default(), A, &mut || { calls += 1; StartOutcome::Started }), Err(CODE_UNREADABLE), "읽지 못하면 시작 0(R9)");
    assert_eq!((calls, f.writes()), (0, 0));
    f.0.lock().unwrap().read_err = None;
    let mut t = Tr::default();
    let order = std::cell::RefCell::new(Vec::<String>::new());
    let got = r.start(&mut t, A, &mut || {
        order.borrow_mut().push("start".into());
        StartOutcome::Started
    });
    assert_eq!(got, Ok(()), "읽기가 되면 다음 시작에서 회복(긍정 전제)");
    assert_eq!(t.calls, v(&[B]), "남은 이름을 먼저 정리");
    assert_eq!(f.names(), v(&[A]));
}

#[test]
fn r8_name_limit() {
    let names: Vec<String> = (1..=MAX_NAMES).map(|i| format!("sumun-collector-{i}-0000abcd")).collect();
    let refs: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
    // 16개 모두 멈춤 실패 → 새 세션 0
    let f = Fake::with(&refs);
    let mut r = rec(&f);
    let mut t = Tr::default();
    for n in &names {
        t.result.insert(n.clone(), StopResult::Failed(5));
    }
    let mut calls = 0;
    assert_eq!(r.start(&mut t, A, &mut || { calls += 1; StartOutcome::Started }), Err(CODE_FULL));
    assert_eq!(calls, 0);
    assert_eq!(f.names().len(), MAX_NAMES, "기록 그대로");
    // 15개 실패 → 시작 1번, 16개
    let f = Fake::with(&refs[..MAX_NAMES - 1]);
    let mut r = rec(&f);
    let mut t = Tr::default();
    for n in &names {
        t.result.insert(n.clone(), StopResult::Failed(5));
    }
    assert_eq!(r.start(&mut t, A, &mut || StartOutcome::Started), Ok(()));
    assert_eq!(f.names().len(), MAX_NAMES);
    // 16개 모두 이미 없음(4201) → 정리 뒤 0개, 시작
    let f = Fake::with(&refs);
    let mut r = rec(&f);
    let mut t = Tr::default();
    for n in &names {
        t.result.insert(n.clone(), StopResult::Gone);
    }
    assert_eq!(r.start(&mut t, A, &mut || StartOutcome::Started), Ok(()));
    assert_eq!(f.names(), v(&[A]));
}

#[test]
fn r9_write_count_bounded_no_flush_storm() {
    let f = Fake::default();
    let mut r = rec(&f);
    for i in 0..200u32 {
        let name = format!("sumun-collector-{}-{:08x}", 100 + i, i);
        r.start(&mut Tr::default(), &name, &mut || StartOutcome::Started).unwrap();
        r.end(&mut Tr::default(), &name);
    }
    let w = f.writes();
    assert!((200..=400).contains(&w), "시작·멈춤마다 값 하나 쓰기: {w}");
    assert!(f.names().is_empty());
}

#[test]
fn r10_mem_store_round_trip() {
    let mut m = MemStore::new();
    assert_eq!(m.read(), Ok(Value::Missing));
    m.write(&ms(&[DBG])).unwrap();
    assert_eq!(m.read(), Ok(Value::Data(REG_MULTI_SZ, ms(&[DBG]))));
    // 디버그 기록은 디버그 이름으로 돈다
    let mut r = Record::new(Box::new(MemStore::new()), true);
    assert_eq!(r.start(&mut Tr::default(), DBG, &mut || StartOutcome::Started), Ok(()));
    assert_eq!(r.names(), &v(&[DBG])[..]);
}

// 가짜 서비스 환경: 정리 자리가 확인 뒤·파이프 앞(R15·C25)
struct Env {
    calls: Arc<Mutex<Vec<&'static str>>>,
    token_ok: bool,
}
struct Run(Arc<Mutex<Vec<&'static str>>>);
impl Running for Run {
    fn stop(self: Box<Self>) {
        self.0.lock().unwrap().push("stop");
    }
}
impl ServiceEnv for Env {
    fn report(&mut self, _s: Status) {}
    fn token(&mut self) -> Result<TokenFacts, String> {
        self.calls.lock().unwrap().push("token");
        let good = TokenFacts {
            user: "S-1-5-19".into(),
            groups: vec![sumun::core::service::Group { sid: sumun::core::service::SERVICE_SID.into(), attrs: 0x7 }],
            privileges: vec!["SeChangeNotifyPrivilege".into()],
            restricted: false,
        };
        if self.token_ok {
            Ok(good)
        } else {
            Err("x".into())
        }
    }
    fn harden(&mut self) -> Result<(), String> {
        self.calls.lock().unwrap().push("harden");
        Ok(())
    }
    fn cleanup(&mut self, _stop: &StopSignal) {
        self.calls.lock().unwrap().push("cleanup");
    }
    fn serve(&mut self) -> Result<Box<dyn Running>, String> {
        self.calls.lock().unwrap().push("serve");
        Ok(Box::new(Run(self.calls.clone())))
    }
}

#[test]
fn r11_service_cleans_up_after_checks_before_pipe() {
    let calls = Arc::new(Mutex::new(Vec::new()));
    let stop = StopSignal::new();
    let st = stop.clone();
    let c2 = calls.clone();
    let asker = std::thread::spawn(move || {
        let t = Instant::now();
        while !c2.lock().unwrap().contains(&"serve") && t.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(5));
        }
        st.request();
    });
    run(&mut Env { calls: calls.clone(), token_ok: true }, &["sumun-collector".to_string()], &stop);
    asker.join().unwrap();
    assert_eq!(*calls.lock().unwrap(), vec!["token", "harden", "cleanup", "serve", "stop"]);
    let calls = Arc::new(Mutex::new(Vec::new()));
    run(&mut Env { calls: calls.clone(), token_ok: false }, &["sumun-collector".to_string()], &StopSignal::new());
    assert_eq!(*calls.lock().unwrap(), vec!["token"], "확인 실패면 정리 0(C25)");
}

// HKCU 시험 키(시험마다 새 이름, 끝에 지움 — R19)
struct TestKey(String);
impl TestKey {
    fn new(tag: &str) -> TestKey {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        TestKey(format!(r"Software\sumun-net3e-test-{}-{nanos}-{tag}", std::process::id()))
    }
    fn create(&self) {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&self.0);
        let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, std::ptr::null(), REG_OPTION_NON_VOLATILE, KEY_ALL_ACCESS, std::ptr::null(), &mut h, std::ptr::null_mut()) };
        assert_eq!(r, 0, "시험 키 만들기");
        unsafe { RegCloseKey(h) };
    }
    fn set(&self, ty: u32, bytes: &[u8]) {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&self.0);
        assert_eq!(unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, KEY_ALL_ACCESS, &mut h) }, 0);
        let name = wide(sumun::core::trace_record::VALUE_NAME);
        assert_eq!(unsafe { RegSetValueExW(h, name.as_ptr(), 0, ty, bytes.as_ptr(), bytes.len() as u32) }, 0);
        unsafe { RegCloseKey(h) };
    }
    fn exists(&self) -> bool {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&self.0);
        let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, KEY_QUERY_VALUE, &mut h) };
        if r == 0 {
            unsafe { RegCloseKey(h) };
        }
        r == 0
    }
    fn delete(&self) {
        let w = wide(&self.0);
        unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, w.as_ptr()) };
        let parent = wide(r"Software");
        let leaf = wide(self.0.trim_start_matches(r"Software\"));
        let mut h: HKEY = std::ptr::null_mut();
        if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, parent.as_ptr(), 0, KEY_ALL_ACCESS, &mut h) } == 0 {
            unsafe { windows_sys::Win32::System::Registry::RegDeleteKeyW(h, leaf.as_ptr()) };
            unsafe { RegCloseKey(h) };
        }
    }
}
impl Drop for TestKey {
    fn drop(&mut self) {
        self.delete();
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

#[test]
fn r12_reg_store_reads_raw_writes_multi_sz_never_creates_key() {
    let k = TestKey::new("r12");
    let mut s = RegStore::at(HKEY_CURRENT_USER, &k.0);
    // 키 없음 = 읽지 못함(2), 쓰기도 실패하고 키를 만들지 않음(R3)
    assert_eq!(s.read(), Err(2), "키 없음");
    assert!(s.write(&ms(&[A])).is_err(), "키 없으면 쓰기 실패");
    assert!(!k.exists(), "키를 만들지 않음");
    k.create();
    assert!(k.exists(), "긍정 전제: 시험 도중 키가 있음");
    assert_eq!(s.read(), Ok(Value::Missing), "값 없음");
    s.write(&encode_value(&v(&[A, B]))).expect("쓰기");
    assert_eq!(s.read(), Ok(Value::Data(REG_MULTI_SZ, ms(&[A, B]))), "REG_MULTI_SZ로 그대로");
    // 펼침 없음(K6): REG_EXPAND_SZ는 쓴 바이트 그대로, 형 2
    let mut exp = raw("sumun-collector-%NUMBER_OF_PROCESSORS%-0a1b2c3d");
    exp.extend([0, 0]);
    k.set(2, &exp);
    assert_eq!(s.read(), Ok(Value::Data(2, exp.clone())), "펼치지 않음");
    // 홀수 길이도 그대로 넘김 → 해석에서 거부
    let mut odd = ms(&[A]);
    odd.push(0);
    k.set(REG_MULTI_SZ, &odd);
    assert_eq!(s.read(), Ok(Value::Data(REG_MULTI_SZ, odd.clone())));
    // 큰 값(R8): 본문을 상한 넘게 읽지 않음, 빠르게
    for size in [MAX_BYTES + 2, 64 * 1024, 8 * 1024 * 1024] {
        k.set(REG_MULTI_SZ, &vec![0x41u8; size]);
        let t = Instant::now();
        assert_eq!(s.read(), Ok(Value::TooBig), "{size}바이트");
        assert!(t.elapsed() < Duration::from_millis(100), "{size}바이트: {:?}", t.elapsed());
    }
    // 상한 정확히는 읽음(긍정 전제)
    k.set(REG_MULTI_SZ, &vec![0u8; MAX_BYTES]);
    assert!(matches!(s.read(), Ok(Value::Data(7, b)) if b.len() == MAX_BYTES));
    k.delete();
    assert!(!k.exists());
    assert_eq!(s.read(), Err(2), "키가 지워지면 읽지 못함");
}

#[test]
fn r13_reg_store_reads_under_concurrent_rewrites() {
    let k = TestKey::new("r13");
    k.create();
    let path = k.0.clone();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let st = stop.clone();
    let writer = std::thread::spawn(move || {
        let w = TestKey(path);
        let small = ms(&[A]);
        let big = vec![0x41u8; 100 * 1024];
        let mut i = 0u32;
        while !st.load(std::sync::atomic::Ordering::SeqCst) {
            w.set(REG_MULTI_SZ, if i % 2 == 0 { &small } else { &big });
            i += 1;
        }
        std::mem::forget(w);
    });
    let mut s = RegStore::at(HKEY_CURRENT_USER, &k.0);
    let mut seen = (0, 0);
    for _ in 0..300 {
        let t = Instant::now();
        match s.read() {
            Ok(Value::Data(7, b)) => {
                assert_eq!(b, ms(&[A]), "섞인 값 0");
                seen.0 += 1;
            }
            Ok(Value::TooBig) => seen.1 += 1,
            Ok(Value::Missing) => {}
            other => panic!("예상 밖: {other:?}"),
        }
        assert!(t.elapsed() < Duration::from_secs(1));
    }
    stop.store(true, std::sync::atomic::Ordering::SeqCst);
    writer.join().unwrap();
    assert!(seen.0 + seen.1 > 0, "긍정 전제: 읽음 {seen:?}");
}
