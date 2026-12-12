// [NET-5i] 회귀(구현 전에도 통과해야 정상 — O9): Security 확인이 다른 동사·판정 규칙을 바꾸지 않는다.
// 사례 docs/ai/net5i-cases.md J13(stop·uninstall은 Security를 읽지 않고 결과 그대로 — 회복 길 "제거 → 새 설치"가 막히지 않음)·
// J10(판정 비교 밖: 거부 ACE·ACE 차례·그룹만 다름은 judge_sddl(Security) 통과 — 허용만 셈).
use sumun::core::key_acl::{judge_sddl, Kind};
use sumun::core::svc_install::{stop, uninstall, Config, Outcome, ParamsState, SecurityKey, SetupOs, Status, STOPPED};

const DIR: &str = r"C:\Program Files\sumun";

struct Fake {
    log: Vec<String>,
}

impl Fake {
    fn call(&mut self, n: &str) -> Result<(), u32> {
        self.log.push(n.to_string());
        Ok(())
    }
    fn count(&self, n: &str) -> usize {
        self.log.iter().filter(|l| *l == n).count()
    }
}

impl SetupOs for Fake {
    fn exists(&mut self) -> Result<bool, u32> {
        self.call("exists")?;
        Ok(true)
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
    fn sddl_form(&mut self, s: &str) -> Result<String, u32> {
        Ok(s.to_string())
    }
    fn read_back(&mut self) -> Result<Config, u32> {
        self.call("read_back")?;
        Ok(Config::default())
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
    /// 약한 Security(J1 ⓐ 꼴) — 읽으면 기록됨
    fn security_key(&mut self) -> SecurityKey {
        self.log.push("security_key".to_string());
        SecurityKey::Sddl("O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;;DC;;;IU)".to_string())
    }
}

#[test]
fn r1_j13_stop_and_uninstall_do_not_read_security_and_still_succeed() {
    let mut s = Fake { log: vec![] };
    assert_eq!(stop(&mut s, DIR), Ok(Outcome::Done), "멈춤은 그대로 성공");
    assert!(s.count("status") >= 1, "긍정 전제: 멈춤 길을 탔음");
    assert_eq!(s.count("security_key"), 0, "멈춤은 Security를 읽지 않음");
    let mut u = Fake { log: vec![] };
    assert_eq!(uninstall(&mut u, DIR), Ok(Outcome::Done), "약한 Security 판에서도 제거 성공(회복 길)");
    assert_eq!(u.count("delete"), 1, "긍정 전제: 지우기 1번");
    assert_eq!(u.count("security_key"), 0, "제거는 Security를 읽지 않음");
}

#[test]
fn r2_j10_deny_aces_ace_order_and_group_do_not_change_the_security_verdict() {
    for s in [
        "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)",
        "O:SYG:SYD:P(D;;KA;;;IU)(A;CI;KA;;;SY)(A;CI;KA;;;BA)",
        "O:SYG:SYD:P(A;CI;KA;;;BA)(A;CI;KA;;;SY)",
        "O:SYG:IUD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)",
    ] {
        assert_eq!(judge_sddl(Kind::Security, s), Ok(()), "통과 — {s}");
    }
    assert!(judge_sddl(Kind::Security, "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;;DC;;;IU)").is_err(), "긍정 전제: 허용 ACE의 쓰기는 거부");
}
