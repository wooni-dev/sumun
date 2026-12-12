// [NET-5f] Security 키 판정 고침(K-D1) — 사례 docs/ai/net5f-cases.md T1·T3~T6·T8·T11·T13~T15, 결정 D-T1 (다)·D-T4~D-T7.
// SCM SD 판정 뒤 길의 키 판정(judge_keys_after_scm)은 순수 함수로, SvcChecked가 그 길을 부르는지는 가짜 SCM + 기록하는 가짜 저장소로 본다.
// 실제 OS의 "깨끗한 못 읽음"은 HKCU로 만들 수 없어(검토자 K5) 긍정 전제는 여기(순수)에서 본다(T19).
use std::sync::{Arc, Mutex};
use sumun::core::key_acl::{judge_keys_after_scm, Probe, SecurityTest, WRITE_BITS};
use sumun::core::svc_acl::{ScmOs, SvcChecked};
use sumun::core::svc_plan::service_sddl;
use sumun::core::trace_record::{Store, Value, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED, CODE_UNREADABLE};

const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const CAPABILITY: &str = "S-1-15-3-1024-1065365936-1281604716-3511738428-1654721687-432734479-3232135806-4053264122-3456934681";
const READ_CONTROL: u32 = 0x2_0000;

// 실제 설치(NET-5d — 검토자 K1)의 세 글자
fn real_service() -> String {
    format!("O:BAG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;{CAPABILITY})")
}
const REAL_SECURITY: &str = "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)";
fn real_params() -> String {
    format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;{SVC})")
}

fn seen(sddl: &str, granted: u32) -> Probe {
    Probe::Seen { sddl: sddl.to_string(), granted }
}
fn svc_ok() -> Probe {
    seen(&real_service(), 0x20019)
}
fn par_ok() -> Probe {
    seen(&real_params(), 0x2001B)
}
fn clean() -> SecurityTest {
    SecurityTest { opened: 0, link: false }
}
fn denied() -> Probe {
    Probe::Unreadable(5)
}

#[test]
fn t13_real_install_passes_after_scm() {
    // 실제 세 키: Security는 서비스 토큰이 못 읽음(5), 자기 시험에서 쓰기 비트 하나도 안 열림 → 통과(D-T1 (다))
    assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &clean(), &par_ok()), Ok(()), "실제 설치 판");
    // 관리자가 읽었을 때의 모양이 서비스에 읽혔다면(읽기 계열만 받음) 그것도 통과
    assert_eq!(judge_keys_after_scm(&svc_ok(), &seen(REAL_SECURITY, 0x20019), &clean(), &par_ok()), Ok(()));
    // 같은 입력 10번 같은 결과(T8)
    for _ in 0..10 {
        assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &clean(), &par_ok()), Ok(()));
    }
}

#[test]
fn t1_t5_denied_but_writable_or_link_is_unsafe() {
    // T1: 읽기 제어는 못 하는데 쓰기 계열 비트가 하나라도 열림 → 0x2000_0004(D-T5 (가))
    for b in WRITE_BITS {
        let t = SecurityTest { opened: b, link: false };
        assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &t, &par_ok()), Err(CODE_KEY_UNSAFE), "열린 쓰기 비트 {b:#x}");
    }
    assert_eq!(WRITE_BITS.iter().fold(0, |a, b| a | b), 0x2 | 0x4 | 0x20 | 0x1_0000 | 0x4_0000 | 0x8_0000, "쓰기 계열 6비트");
    // 읽기 계열 밖의 그 밖 비트도 위험(모르는 비트는 쓰기 — D-F7)
    let t = SecurityTest { opened: 0x40, link: false };
    assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &t, &par_ok()), Err(CODE_KEY_UNSAFE), "모르는 비트 0x40");
    // T11: 읽기 계열(값 읽기·열거·알림·읽기 제어)만 열림 → 통과
    let t = SecurityTest { opened: 0x1 | 0x8 | 0x10 | READ_CONTROL, link: false };
    assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &t, &par_ok()), Ok(()), "읽기 계열만");
    // T5: 링크면 거부(못 읽어도, 읽혀도) — D-T7 (가)
    let l = SecurityTest { opened: 0, link: true };
    assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &l, &par_ok()), Err(CODE_KEY_UNSAFE), "못 읽는 링크");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &seen(REAL_SECURITY, 0x20019), &l, &par_ok()), Err(CODE_KEY_UNSAFE), "읽히는 링크");
    // 읽히는 Security도 자기 시험의 쓰기 열림이면 거부
    let t = SecurityTest { opened: 0x2, link: false };
    assert_eq!(judge_keys_after_scm(&svc_ok(), &seen(REAL_SECURITY, 0x20019), &t, &par_ok()), Err(CODE_KEY_UNSAFE));
}

#[test]
fn t3_t6_only_access_denied_is_excused_and_missing_passes() {
    // D-T6 (가): 5만. 그 밖 번호는 확인 못 함
    for e in [1018u32, 6, 87, 1346, 122, 1450, 3, 1, 0xFFFF_FFFF] {
        assert_eq!(judge_keys_after_scm(&svc_ok(), &Probe::Unreadable(e), &clean(), &par_ok()), Err(CODE_KEY_UNVERIFIED), "Security 못 읽음 {e}");
    }
    // D-T4 (가): 없음은 통과
    assert_eq!(judge_keys_after_scm(&svc_ok(), &Probe::Missing, &clean(), &par_ok()), Ok(()), "Security 없음");
}

#[test]
fn t4_excuse_does_not_spread_to_other_keys() {
    // 서비스 키·Parameters 못 읽음은 Security가 무엇이든 확인 못 함
    for sec in [denied(), Probe::Missing, seen(REAL_SECURITY, 0x20019)] {
        assert_eq!(judge_keys_after_scm(&denied(), &sec, &clean(), &par_ok()), Err(CODE_KEY_UNVERIFIED), "서비스 키 5, Security {sec:?}");
        assert_eq!(judge_keys_after_scm(&svc_ok(), &sec, &clean(), &denied()), Err(CODE_KEY_UNVERIFIED), "Parameters 5, Security {sec:?}");
        assert_eq!(judge_keys_after_scm(&Probe::Missing, &sec, &clean(), &par_ok()), Err(CODE_UNREADABLE), "서비스 키 없음");
        assert_eq!(judge_keys_after_scm(&svc_ok(), &sec, &clean(), &Probe::Missing), Err(CODE_UNREADABLE), "Parameters 없음");
    }
}

#[test]
fn t6_t8_t14_other_keys_still_judged() {
    // T6: 서비스 키에 남의 하위 키 만들기 → Security 판정과 상관없이 거부(갈음 근거 ③)
    // (검토자 예의 `(A;CI;CC;;;IU)`는 키 권한으로 CC = 값 읽기라 R21 허용 — 쓰기인 DC로 씀)
    for ace in ["(A;;LC;;;BU)", "(A;;LC;;;S-1-5-80-0)", "(A;CI;DC;;;IU)"] {
        let s = seen(&format!("{}{ace}", real_service()), 0x20019);
        assert_eq!(judge_keys_after_scm(&s, &denied(), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE), "서비스 키 {ace}");
    }
    // 서비스 키 받은 권한에 쓰기 → 거부
    assert_eq!(judge_keys_after_scm(&seen(&real_service(), 0x20019 | 0x4), &denied(), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE));
    // T8: 허용된 Security가 Parameters 틀림을 가리지 않음
    let bad_par = seen(&format!("{}(A;;KA;;;LS)", real_params()), 0x2001B);
    assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &clean(), &bad_par), Err(CODE_KEY_UNSAFE), "Parameters 틀림");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &denied(), &clean(), &seen(&real_params(), 0x2001F)), Err(CODE_KEY_UNSAFE), "Parameters 받은 하위 키 만들기");
    assert_eq!(
        judge_keys_after_scm(&svc_ok(), &denied(), &clean(), &seen(&format!("{}(A;CIIO;KA;;;CO)", real_params()), 0x2001B)),
        Err(CODE_KEY_UNSAFE),
        "Parameters 상속 전용 CO"
    );
    // T14: 읽히는 Security는 NET-3f 판정 그대로
    let sec = |extra: &str, g: u32| seen(&format!("{REAL_SECURITY}{extra}"), g);
    assert_eq!(judge_keys_after_scm(&svc_ok(), &sec(&format!("(A;;KA;;;{SVC})"), 0x20019), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE), "svc 전체");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &sec("(A;;KR;;;BU)", 0x20019), &clean(), &par_ok()), Ok(()), "읽기 열림 허용(R21)");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &seen("O:LSG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)", 0x20019), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE), "주인 LS");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &seen("O:SYD:NO_ACCESS_CONTROL", 0x20019), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE), "NULL DACL");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &sec("", 0x20019 | 0x2), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE), "읽히는데 받은 값 쓰기");
    // 서비스 키·Parameters 회귀(같은 함수 길)
    assert_eq!(judge_keys_after_scm(&seen(&format!("{}(A;CI;KA;;;{SVC})", real_service()), 0x20019), &denied(), &clean(), &par_ok()), Err(CODE_KEY_UNSAFE));
}

// ── SvcChecked 길: 가짜 SCM + 기록하는 가짜 저장소 ──

#[derive(Clone)]
struct FakeScm {
    sd: String,
}
impl ScmOs for FakeScm {
    fn impersonating(&mut self) -> bool {
        false
    }
    fn connect(&mut self) -> Result<usize, u32> {
        Ok(1)
    }
    fn open(&mut self, _scm: usize, _name: &str, access: u32) -> Result<usize, u32> {
        // 읽기 제어·질의 열기와 읽기 계열(LC)만 열림
        if access == READ_CONTROL || access & !(0x4 | READ_CONTROL) == 0 {
            Ok(2)
        } else {
            Err(5)
        }
    }
    fn query(&mut self, _svc: usize, _cap: u32) -> Result<String, (u32, u32)> {
        Ok(self.sd.clone())
    }
    fn close(&mut self, _h: usize) {}
}

struct RecStore {
    calls: Arc<Mutex<Vec<&'static str>>>,
    after: Result<(), u32>,
}
impl Store for RecStore {
    fn read(&mut self) -> Result<Value, u32> {
        Ok(Value::Missing)
    }
    fn write(&mut self, _bytes: &[u8]) -> Result<(), u32> {
        Ok(())
    }
    fn check(&mut self) -> Result<(), u32> {
        self.calls.lock().unwrap().push("check");
        Ok(())
    }
    fn check_after_service_sd(&mut self) -> Result<(), u32> {
        self.calls.lock().unwrap().push("after");
        self.after
    }
}

fn plan() -> String {
    format!("O:SYG:SY{}", service_sddl())
}

#[test]
fn t8_svc_checked_uses_after_scm_path_only_after_sd_passes() {
    let calls: Arc<Mutex<Vec<&'static str>>> = Arc::default();
    let mut s = SvcChecked::new(Box::new(FakeScm { sd: plan() }), Box::new(RecStore { calls: calls.clone(), after: Ok(()) }));
    assert_eq!(s.check(), Ok(()), "계획 SD — 통과");
    assert_eq!(calls.lock().unwrap().clone(), vec!["after"], "SD 판정 통과 뒤 SCM 뒤 길 한 번, 키 판정만 부르는 길 0");
    // 안쪽 결과를 그대로 돌려줌(가리지 않음)
    let calls2: Arc<Mutex<Vec<&'static str>>> = Arc::default();
    let mut s2 = SvcChecked::new(Box::new(FakeScm { sd: plan() }), Box::new(RecStore { calls: calls2.clone(), after: Err(CODE_KEY_UNSAFE) }));
    assert_eq!(s2.check(), Err(CODE_KEY_UNSAFE));
    assert_eq!(calls2.lock().unwrap().clone(), vec!["after"]);
    // 매번 다시(이전 결과를 쓰지 않음 — T17)
    for _ in 0..3 {
        let _ = s.check();
    }
    assert_eq!(calls.lock().unwrap().len(), 4, "확인마다 한 번씩");
}
