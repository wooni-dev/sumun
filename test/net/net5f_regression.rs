// [NET-5f] 회귀(구현 전에도 통과해야 정상 — O9·O15) — 사례 docs/ai/net5f-cases.md T7 ⓐ·T8·T9·T13 글자·T15.
// 키 판정만 부르는 길(judge_keys — SCM SD 판정 없이)은 Security 못 읽음(5)을 그대로 "확인 못 함"으로 둔다(T8, D-T1 (다) ①).
use std::sync::{Arc, Mutex};
use sumun::core::key_acl::{judge_keys, judge_sddl, Kind, Probe};
use sumun::core::svc_acl::{judge_service_sddl, ScmOs, SvcChecked, CODE_SVC_UNSAFE, CODE_SVC_UNVERIFIED};
use sumun::core::svc_plan::service_sddl;
use sumun::core::trace_record::{Store, Value, CODE_FULL, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED, CODE_UNREADABLE, CODE_UNWRITABLE};

const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const CAPABILITY: &str = "S-1-15-3-1024-1065365936-1281604716-3511738428-1654721687-432734479-3232135806-4053264122-3456934681";
const READ_CONTROL: u32 = 0x2_0000;

fn real_service() -> String {
    format!("O:BAG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;{CAPABILITY})")
}
const REAL_SECURITY: &str = "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)";
fn real_params() -> String {
    format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;{SVC})")
}
fn plan() -> String {
    format!("O:SYG:SY{}", service_sddl())
}

#[test]
fn t13_real_strings_are_allowed_by_existing_judges() {
    assert_eq!(judge_sddl(Kind::Service, &real_service()), Ok(()), "실제 서비스 키 글자");
    assert_eq!(judge_sddl(Kind::Parameters, &real_params()), Ok(()), "실제 Parameters 글자");
    assert_eq!(judge_sddl(Kind::Security, REAL_SECURITY), Ok(()), "관리자가 읽은 실제 Security 글자");
    assert_eq!(judge_service_sddl(&plan()), Ok(()), "실제 SCM SD(계획 SD, 주인 SY)");
}

#[test]
fn t8_key_only_path_keeps_denied_security_unverified() {
    let svc = Probe::Seen { sddl: real_service(), granted: 0x20019 };
    let par = Probe::Seen { sddl: real_params(), granted: 0x2001B };
    assert_eq!(judge_keys(&svc, &Probe::Unreadable(5), &par), Err(CODE_KEY_UNVERIFIED), "SCM SD 판정 없는 길: Security 5는 확인 못 함");
    assert_eq!(judge_keys(&svc, &Probe::Missing, &par), Ok(()), "긍정 전제: 같은 길 Security 없음은 통과");
}

#[test]
fn t15_codes_unchanged() {
    let codes = [CODE_UNREADABLE, CODE_UNWRITABLE, CODE_FULL, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED, CODE_SVC_UNSAFE, CODE_SVC_UNVERIFIED];
    assert_eq!(codes, [0x2000_0001, 0x2000_0002, 0x2000_0003, 0x2000_0004, 0x2000_0005, 0x2000_0006, 0x2000_0007]);
}

#[derive(Clone)]
struct FakeScm {
    sd: String,
    imp: bool,
}
impl ScmOs for FakeScm {
    fn impersonating(&mut self) -> bool {
        self.imp
    }
    fn connect(&mut self) -> Result<usize, u32> {
        Ok(1)
    }
    fn open(&mut self, _scm: usize, _name: &str, access: u32) -> Result<usize, u32> {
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

struct RecStore(Arc<Mutex<usize>>);
impl Store for RecStore {
    fn read(&mut self) -> Result<Value, u32> {
        Ok(Value::Missing)
    }
    fn write(&mut self, _bytes: &[u8]) -> Result<(), u32> {
        Ok(())
    }
    fn check(&mut self) -> Result<(), u32> {
        *self.0.lock().unwrap() += 1;
        Ok(())
    }
    fn check_after_service_sd(&mut self) -> Result<(), u32> {
        *self.0.lock().unwrap() += 1;
        Ok(())
    }
}

#[test]
fn t7_t9_scm_failure_comes_first_and_inner_is_not_checked() {
    for (sd, imp, want) in [
        (format!("{}(A;;DC;;;IU)", plan()), false, CODE_SVC_UNSAFE),
        (plan(), true, CODE_SVC_UNVERIFIED),
    ] {
        let n = Arc::new(Mutex::new(0usize));
        let mut s = SvcChecked::new(Box::new(FakeScm { sd: sd.clone(), imp }), Box::new(RecStore(n.clone())));
        assert_eq!(s.check(), Err(want), "SD {sd} 흉내 {imp}");
        assert_eq!(*n.lock().unwrap(), 0, "안쪽 확인 0");
    }
    // 긍정 전제: 계획 SD면 안쪽 확인 1번
    let n = Arc::new(Mutex::new(0usize));
    let mut s = SvcChecked::new(Box::new(FakeScm { sd: plan(), imp: false }), Box::new(RecStore(n.clone())));
    assert_eq!(s.check(), Ok(()));
    assert_eq!(*n.lock().unwrap(), 1);
}
