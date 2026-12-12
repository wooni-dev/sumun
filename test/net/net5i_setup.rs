// [NET-5i] 설치 도우미의 Security 키 확인(가짜 OS — 호출 기록으로 차례·실패 처리를 본다).
// 사례 docs/ai/net5i-cases.md J1(서비스 토큰에 없는 주체의 쓰기 — net5f T2)·J2(링크)·J3(오류 번호 — 5도 실패)·J4(없음)·J5(차례)·J6·J7(되돌림)·
// J8(수집기와 같은 판정 함수)·J15(종료 코드·실패에 SDDL 글자 0)·J18(경로). 결정 D-J1 (가)·D-J2 (가)·D-J3 (가)·D-J4 (가)·D-J6 (다)·D-J7 (가).
// "없다" 단언 앞에 긍정 전제(O30). 판정 결과 단언은 순수 글자로만(J17 — HKCU 글자는 주인이 ME라 쓰지 않음).
use sumun::core::key_acl::{judge_sddl, Kind};
use sumun::core::svc_install::{decode_exit, install, judge_security, security_path, Config, Fail, ParamsState, SecurityKey, SetupOs, Status, STOPPED, verb_exit_code};
use sumun::core::svc_plan::Verb;

const DIR: &str = r"C:\Program Files\sumun";
const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
/// SCM이 만든 실제 모양(net5f K1)
const SCM_FORM: &str = "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)";

struct Fake {
    log: Vec<String>,
    exists: bool,
    security: SecurityKey,
    want: Config,
}

impl Fake {
    fn new(exists: bool, security: SecurityKey) -> Fake {
        Fake { log: vec![], exists, security, want: sumun::core::svc_install::expected(DIR).unwrap() }
    }
    fn call(&mut self, name: &str) -> Result<(), u32> {
        self.log.push(name.to_string());
        Ok(())
    }
    fn count(&self, name: &str) -> usize {
        self.log.iter().filter(|l| *l == name).count()
    }
    fn pos(&self, name: &str) -> Option<usize> {
        self.log.iter().position(|l| l == name)
    }
}

impl SetupOs for Fake {
    fn exists(&mut self) -> Result<bool, u32> {
        self.call("exists")?;
        Ok(self.exists)
    }
    fn create(&mut self, _: &str) -> Result<(), u32> {
        self.call("create")
    }
    fn reconfigure(&mut self, _: &str) -> Result<(), u32> {
        self.call("reconfigure")
    }
    fn set_sd(&mut self, _: &str) -> Result<(), u32> {
        self.call("set_sd")
    }
    fn set_sid_type(&mut self, _: u32) -> Result<(), u32> {
        self.call("set_sid_type")
    }
    fn set_privileges(&mut self, _: &[&str]) -> Result<(), u32> {
        self.call("set_privileges")
    }
    fn set_failure(&mut self, _: u32, _: &[u32]) -> Result<(), u32> {
        self.call("set_failure")
    }
    fn set_failure_flag(&mut self, _: bool) -> Result<(), u32> {
        self.call("set_failure_flag")
    }
    fn params(&mut self) -> Result<ParamsState, u32> {
        self.call("params")?;
        Ok(ParamsState { exists: true, ..Default::default() })
    }
    fn params_create(&mut self, _: &str) -> Result<(), u32> {
        self.call("params_create")
    }
    fn params_set_sd(&mut self, _: &str) -> Result<(), u32> {
        self.call("params_set_sd")
    }
    fn params_delete_value(&mut self, _: &str) -> Result<(), u32> {
        self.call("params_delete_value")
    }
    fn wer(&mut self, add: bool) -> Result<(), u32> {
        self.call(if add { "wer+" } else { "wer-" })
    }
    fn sddl_form(&mut self, sddl: &str) -> Result<String, u32> {
        Ok(sddl.to_string())
    }
    fn read_back(&mut self) -> Result<Config, u32> {
        self.call("read_back")?;
        Ok(self.want.clone())
    }
    fn start(&mut self) -> Result<(), u32> {
        self.call("start")
    }
    fn stop(&mut self) -> Result<(), u32> {
        self.call("stop")
    }
    fn status(&mut self) -> Result<Status, u32> {
        self.call("status")?;
        Ok(Status { state: STOPPED, pid: 0 })
    }
    fn wait(&mut self, _: u32) {}
    fn pid_exe(&mut self, _: u32) -> Result<String, u32> {
        Ok(String::new())
    }
    fn kill(&mut self, _: u32) -> Result<(), u32> {
        self.call("kill")
    }
    fn delete(&mut self) -> Result<(), u32> {
        self.call("delete")
    }
    fn stop_session(&mut self, _: &str) -> Result<(), u32> {
        self.call("stop_session")
    }
    fn security_key(&mut self) -> SecurityKey {
        self.log.push("security_key".to_string());
        self.security.clone()
    }
}

/// J1 ⓐ~ⓟ: 서비스 토큰에 없는 주체(또는 서비스에 쓰기)·주인 틀림·DACL 없음 꼴
fn weak() -> Vec<String> {
    let scm = "(A;CI;KA;;;SY)(A;CI;KA;;;BA)";
    vec![
        format!("O:SYG:SYD:P{scm}(A;;DC;;;IU)"),
        format!("O:SYG:SYD:P{scm}(A;CI;KA;;;S-1-5-21-1-2-3-1001)"),
        format!("O:SYG:SYD:P{scm}(A;;KA;;;S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464)"),
        format!("O:SYG:SYD:P{scm}(A;;WD;;;AU)"),
        format!("O:SYG:SYD:P{scm}(A;;WO;;;WD)"),
        format!("O:SYG:SYD:P{scm}(A;;SD;;;BU)"),
        format!("O:SYG:SYD:P{scm}(A;;KW;;;{SVC})"),
        format!("O:SYG:SYD:P{scm}(A;;GA;;;IU)"),
        format!("O:SYG:SYD:P{scm}(A;;0x2;;;IU)"),
        format!("O:SYG:SYD:P{scm}(XA;;KA;;;IU;(Member_of {{SID(BA)}}))"),
        format!("O:SYG:SYD:P{scm}(OA;;KA;00000000-0000-0000-0000-000000000001;;IU)"),
        format!("O:IUG:SYD:P{scm}"),
        format!("O:S-1-5-21-1-2-3-1001G:SYD:P{scm}"),
        format!("O:LSG:SYD:P{scm}"),
        format!("O:{SVC}G:SYD:P{scm}"),
        "O:SYG:SYD:NO_ACCESS_CONTROL".to_string(),
        "O:SYG:SY".to_string(),
        format!("O:SYG:SYD:P(D;;KA;;;IU){scm}(A;;KA;;;IU)"),
        format!("O:SYG:SYD:P{scm}(A;CIIO;KA;;;IU)"),
    ]
}

/// 긍정 전제: 받아야 하는 꼴(net5f K1·K3, 검토자 J1 긍정 전제)
fn good() -> Vec<String> {
    vec![
        SCM_FORM.to_string(),
        "O:BAG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)".to_string(),
        "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;CI;KR;;;BU)".to_string(),
        "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;CIIO;KA;;;CO)".to_string(),
        "O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)".to_string(),
        "O:SYG:SYD:PAI(A;CI;KA;;;SY)(A;CI;KA;;;BA)".to_string(),
    ]
}

#[test]
fn i1_j1_weak_security_dacl_fails_a_new_install_and_undoes_it() {
    for s in good() {
        let mut f = Fake::new(false, SecurityKey::Sddl(s.clone()));
        let r = install(&mut f, DIR);
        assert!(r.is_ok(), "긍정 전제: 받아야 하는 꼴은 설치 성공 — {s}: {r:?}");
        assert_eq!(f.count("start"), 1, "긍정 전제: 시작 1번 — {s}");
        assert_eq!(f.count("delete"), 0, "긍정 전제: 되돌림 0 — {s}");
    }
    for s in weak() {
        let mut f = Fake::new(false, SecurityKey::Sddl(s.clone()));
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "약한 Security는 설치 실패(J1) — {s}");
        // [NET-5j] 원래 기대 "실패 1 그대로"(D-J7 (가)) → Security SD 단계 코드(D-G4 (가), O93)
        assert_eq!(decode_exit(verb_exit_code(Verb::Install, &r)), Some((Verb::Install, "Security SD", 0, false)), "종료 코드가 Security SD 단계 — {s}");
        assert_eq!(f.count("start"), 0, "시작 0 — {s}");
        assert_eq!((f.count("wer-"), f.count("delete")), (1, 1), "이번 설치가 만든 것 되돌림(D-I12) — {s}");
    }
}

#[test]
fn i2_j6_weak_security_fails_an_update_without_deleting_the_existing_service() {
    let mut ok = Fake::new(true, SecurityKey::Sddl(SCM_FORM.to_string()));
    assert!(install(&mut ok, DIR).is_ok(), "긍정 전제: 업데이트 + SCM 꼴은 성공");
    assert_eq!(ok.count("start"), 1);
    for s in weak() {
        let mut f = Fake::new(true, SecurityKey::Sddl(s.clone()));
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "업데이트도 약한 Security면 실패(D-J1 (가)) — {s}");
        assert_eq!(f.count("start"), 0, "시작 0 — {s}");
        assert_eq!((f.count("delete"), f.count("wer-")), (0, 0), "이미 있던 등록은 지우지 않음(D-I12·I21) — {s}");
        assert_eq!(f.count("reconfigure"), 1, "긍정 전제: 업데이트 길을 탔음 — {s}");
    }
}

#[test]
fn i3_j2_j3_j4_link_and_read_errors_fail_only_true_missing_passes() {
    let mut m = Fake::new(false, SecurityKey::Missing);
    assert!(install(&mut m, DIR).is_ok(), "진짜 없음(OPEN_LINK로도 2)은 통과(D-J3 (가)·D-T4)");
    assert_eq!(m.count("start"), 1, "긍정 전제: 없음 판은 시작 1번");
    let mut cases = vec![SecurityKey::Link];
    for e in [5u32, 1018, 6, 87, 122, 234, 1450, 3, 1346, 0xFFFF_FFFF] {
        cases.push(SecurityKey::Error(e));
    }
    for c in cases {
        let mut f = Fake::new(false, c.clone());
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "링크·읽기 실패(5 포함)는 설치 실패(D-J2·D-J4) — {c:?}");
        assert_eq!(f.count("start"), 0, "시작 0 — {c:?}");
        assert_eq!(f.count("delete"), 1, "새 설치는 되돌림 — {c:?}");
        assert!(judge_security(&c).is_err(), "판정 함수도 실패 — {c:?}");
    }
    assert_eq!(judge_security(&SecurityKey::Missing), Ok(()), "판정 함수: 없음 통과");
}

#[test]
fn i4_j5_security_is_read_once_after_read_back_and_before_start() {
    let mut f = Fake::new(false, SecurityKey::Sddl(SCM_FORM.to_string()));
    install(&mut f, DIR).expect("설치");
    assert_eq!(f.count("security_key"), 1, "Security 읽기 1번(J5 ⓒ 캐시 없음)");
    let (sk, rb, st, sd) = (f.pos("security_key").unwrap(), f.pos("read_back").unwrap(), f.pos("start").unwrap(), f.pos("set_sd").unwrap());
    assert!(sk > sd && sk > rb, "set_sd·다시 읽기 뒤(J5 ⓐ): {:?}", f.log);
    assert!(sk < st, "시작 앞(J5 ⓑ): {:?}", f.log);
    let mut u = Fake::new(true, SecurityKey::Sddl(SCM_FORM.to_string()));
    install(&mut u, DIR).expect("업데이트");
    assert_eq!(u.count("security_key"), 1, "업데이트 길도 1번");
    assert!(u.pos("security_key").unwrap() > u.pos("read_back").unwrap() && u.pos("security_key").unwrap() < u.pos("start").unwrap(), "업데이트 길 차례: {:?}", u.log);
}

#[test]
fn i5_j8_helper_verdict_is_the_collector_judge_sddl_security_verdict() {
    let mut all = weak();
    all.extend(good());
    all.push("O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;;KR;;;한)".to_string());
    all.push(String::new());
    let mut seen = (0, 0);
    for s in all {
        let want = judge_sddl(Kind::Security, &s).is_ok();
        assert_eq!(judge_security(&SecurityKey::Sddl(s.clone())).is_ok(), want, "도우미 판정 = judge_sddl(Security) — {s}");
        if want {
            seen.0 += 1
        } else {
            seen.1 += 1
        }
    }
    assert!(seen.0 >= 6 && seen.1 >= 19, "긍정 전제: 통과·실패 판이 모두 있음 {seen:?}");
}

#[test]
fn i6_j15_failure_carries_only_a_static_step_name_and_no_sddl_text() {
    let s = "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;;KA;;;S-1-5-21-1-2-3-1001)".to_string();
    let r = judge_security(&SecurityKey::Sddl(s));
    let Err(Fail(what, code)) = r else { panic!("약한 꼴은 실패여야 함: {r:?}") };
    assert!(!what.is_empty(), "긍정 전제: 단계 이름이 있음");
    assert!(!what.contains("S-1-") && !what.contains("O:") && !what.contains("D:"), "실패에 SID·SDDL 글자 0: {what}");
    assert_eq!(code, 0, "판정 실패는 OS 번호 0");
    let Err(Fail(_, e)) = judge_security(&SecurityKey::Error(1018)) else { panic!("읽기 실패는 실패") };
    assert_eq!(e, 1018, "읽기 실패는 OS 번호 그대로");
}

#[test]
fn i7_j18_security_path_is_built_from_the_service_parameters_constant() {
    assert_eq!(security_path(), r"SYSTEM\CurrentControlSet\Services\sumun-collector\Security");
    let parent = sumun::core::trace_record::SERVICE_PARAMETERS.rsplit_once('\\').unwrap().0;
    assert_eq!(security_path(), format!(r"{parent}\Security"), "수집기 판정 경로와 같은 글자(reg_store)");
}
