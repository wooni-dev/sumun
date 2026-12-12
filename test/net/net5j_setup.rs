// [NET-5j] 도우미 실패 종료 코드 — 동사·단계·Win32 번호(가짜 OS로 단계마다 실패를 넣어 본다).
// 사례 docs/ai/net5g-cases.md G11(단계마다 다른 표시·주입 번호 그대로)·G17(종료 코드 표 충돌)·G21(모든 동사·모든 실패 길).
// 결정 D-G4 (가)·D-G5 (가), NET-5j 계획 D-K1~D-K6. "없다" 단언 앞에 긍정 전제(O30).
use sumun::core::svc_install::{
    decode_exit, fail_code, install, step_no, stop, uninstall, verb_exit_code, Config, Fail, Outcome, ParamsState, SecurityKey, SetupOs, Status, STEPS, STOPPED,
};
use sumun::core::svc_plan::{Verb, EXIT_OK, EXIT_REBOOT};

const DIR: &str = r"C:\Program Files\sumun";
const RUNNING: u32 = 4;

struct Fake {
    log: Vec<String>,
    exists: bool,
    running: bool,
    fail_at: Option<&'static str>,
    code: u32,
    params: ParamsState,
    tamper: Option<fn(&mut Config)>,
    security: SecurityKey,
    want: Config,
}

impl Fake {
    fn new(exists: bool) -> Fake {
        Fake {
            log: vec![],
            exists,
            running: false,
            fail_at: None,
            code: 0,
            params: ParamsState { exists, values: vec![("Old".into(), 1, vec![0, 0])], ..Default::default() },
            tamper: None,
            security: SecurityKey::Missing,
            want: sumun::core::svc_install::expected(DIR).unwrap(),
        }
    }
    fn call(&mut self, name: &str) -> Result<(), u32> {
        self.log.push(name.to_string());
        if self.fail_at == Some(name) {
            return Err(self.code);
        }
        Ok(())
    }
    fn count(&self, name: &str) -> usize {
        self.log.iter().filter(|l| *l == name).count()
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
        Ok(self.params.clone())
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
        self.call("sddl_form")?;
        Ok(sddl.to_string())
    }
    fn read_back(&mut self) -> Result<Config, u32> {
        self.call("read_back")?;
        let mut c = self.want.clone();
        if let Some(t) = self.tamper {
            t(&mut c);
        }
        Ok(c)
    }
    fn start(&mut self) -> Result<(), u32> {
        self.call("start")
    }
    fn stop(&mut self) -> Result<(), u32> {
        self.call("stop")
    }
    fn status(&mut self) -> Result<Status, u32> {
        self.call("status")?;
        Ok(Status { state: if self.running { RUNNING } else { STOPPED }, pid: 0 })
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

/// 맞춰 보기 15칸(`matches`의 이름)과 그 칸만 틀리게 하는 변형
fn tampers() -> Vec<(&'static str, fn(&mut Config))> {
    vec![
        ("ImagePath", |c| c.image_path = r"C:\x.exe".into()),
        ("서비스 종류", |c| c.service_type = 0x110),
        ("시작 종류", |c| c.start_type = 3),
        ("오류 처리", |c| c.error_control = 0),
        ("계정", |c| c.account = "LocalSystem".into()),
        ("의존 서비스", |c| c.dependencies = "Tcpip".into()),
        ("그룹", |c| c.group = "x".into()),
        ("SID 종류", |c| c.sid_type = 0),
        ("특권", |c| c.privileges.push("SeImpersonatePrivilege".into())),
        ("실패 셈 간격", |c| c.failure_reset = 1),
        ("실패 동작", |c| c.failure_actions.clear()),
        ("실패 명령", |c| c.failure_command = r"C:\x.exe".into()),
        ("실패 깃발", |c| c.failure_noncrash = !c.failure_noncrash),
        ("서비스 SD", |c| c.service_sddl = "D:(A;;GA;;;WD)".into()),
        ("Parameters SD", |c| c.params_sddl = "D:(A;;KA;;;WD)".into()),
    ]
}

/// 업데이트 길(서비스 있음)에서 실패를 하나씩 넣은 판: (판 이름, 기대 단계, 기대 번호, 판 만들기)
fn update_cases() -> Vec<(String, String, u32, Fake)> {
    let mut out = vec![];
    let inject = [
        ("status", "상태"),
        ("reconfigure", "다시 설정"),
        ("set_sd", "서비스 SD"),
        ("set_sid_type", "SID 종류"),
        ("set_privileges", "특권"),
        ("set_failure", "실패 동작"),
        ("set_failure_flag", "실패 깃발"),
        ("params", "Parameters 읽기"),
        ("params_set_sd", "Parameters SD"),
        ("params_delete_value", "Parameters 값 지우기"),
        ("wer+", "WER 제외"),
        ("sddl_form", "SD 꼴"),
        ("read_back", "다시 읽기"),
        ("start", "시작"),
    ];
    for (i, (call, step)) in inject.iter().enumerate() {
        let mut f = Fake::new(true);
        f.fail_at = Some(call);
        f.code = 1000 + i as u32;
        out.push((format!("주입 {call}"), step.to_string(), 1000 + i as u32, f));
    }
    let mut f = Fake::new(true);
    f.running = true;
    out.push(("멈추지 않음".into(), "서비스가 멈추지 않음".into(), 0, f));
    let mut f = Fake::new(true);
    f.params.link = true;
    out.push(("Parameters 링크".into(), "Parameters에 링크·하위 키".into(), 0, f));
    for (what, t) in tampers() {
        let mut f = Fake::new(true);
        f.tamper = Some(t);
        out.push((format!("맞춰 보기 {what}"), format!("맞춰 보기: {what}"), 0, f));
    }
    let mut f = Fake::new(true);
    f.security = SecurityKey::Link;
    out.push(("Security 링크".into(), "Security 링크".into(), 0, f));
    let mut f = Fake::new(true);
    f.security = SecurityKey::Error(1018);
    out.push(("Security 읽기".into(), "Security 읽기".into(), 1018, f));
    let mut f = Fake::new(true);
    f.security = SecurityKey::Sddl("O:IUG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)".into());
    out.push(("Security SD".into(), "Security SD".into(), 0, f));
    out
}

fn assert_distinct(codes: &[(String, i32)]) {
    for (i, (a, ca)) in codes.iter().enumerate() {
        for (b, cb) in &codes[i + 1..] {
            assert_ne!(ca, cb, "서로 다른 판은 다른 코드(G11): {a} / {b} = {ca:#x}");
        }
    }
}

#[test]
fn j1_g11_each_update_step_failure_gives_its_own_code_and_the_injected_number() {
    let mut ok = Fake::new(true);
    let r = install(&mut ok, DIR);
    assert_eq!(r, Ok(Outcome::Done), "긍정 전제: 실패를 넣지 않은 업데이트는 성공 — {:?}", ok.log);
    assert_eq!(verb_exit_code(Verb::Install, &r), EXIT_OK, "긍정 전제: 성공 0");
    let cases = update_cases();
    assert!(cases.len() >= 34, "긍정 전제: 판 수 {}", cases.len());
    let mut codes = vec![];
    for (name, step, num, mut f) in cases {
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "{name}: 업데이트 실패 — {:?}", f.log);
        let code = verb_exit_code(Verb::Install, &r);
        assert_eq!(decode_exit(code), Some((Verb::Install, step_name(&step), num, false)), "{name}: 코드 {code:#x}이 그 단계·번호를 담음");
        if name != "주입 start" {
            assert_eq!(f.count("start"), 0, "{name}: 시작 0(D-G6 그대로)");
        }
        assert_eq!(f.count("delete"), 0, "{name}: 업데이트는 옛 등록을 지우지 않음(I21 그대로)");
        codes.push((name, code));
    }
    assert_distinct(&codes);
}

/// STEPS 표 안의 같은 이름(&'static str) — 표에 없으면 시험 글자 그대로 비교되어 실패한다
fn step_name(s: &str) -> &'static str {
    STEPS.iter().copied().find(|x| *x == s).unwrap_or("(표에 없음)")
}

#[test]
fn j2_g11_new_install_steps_have_codes_and_rollback_is_unchanged() {
    let mut codes = vec![];
    for (call, step) in [("exists", "서비스 있나"), ("create", "만들기"), ("params_create", "Parameters 만들기"), ("set_sd", "서비스 SD")] {
        let mut f = Fake::new(false);
        f.fail_at = Some(call);
        f.code = 1072;
        let r = install(&mut f, DIR);
        let code = verb_exit_code(Verb::Install, &r);
        assert_eq!(decode_exit(code), Some((Verb::Install, step_name(step), 1072, false)), "새 설치 {call}: {code:#x}");
        let undo = if call == "set_sd" || call == "params_create" { 1 } else { 0 };
        assert_eq!(f.count("delete"), undo, "새 설치 {call}: 이번에 만든 것만 되돌림(D-I12 그대로) — {:?}", f.log);
        codes.push((call.to_string(), code));
    }
    assert_distinct(&codes);
}

#[test]
fn j3_g21_stop_and_uninstall_failures_carry_verb_and_step() {
    let mut cases: Vec<(String, Verb, &str, u32, Fake)> = vec![];
    let mut f = Fake::new(true);
    f.running = true;
    cases.push(("stop 멈추지 않음".into(), Verb::Stop, "서비스가 멈추지 않음", 0, f));
    let mut f = Fake::new(true);
    f.fail_at = Some("exists");
    f.code = 5;
    cases.push(("stop 서비스 있나".into(), Verb::Stop, "서비스 있나", 5, f));
    let mut f = Fake::new(true);
    f.fail_at = Some("status");
    f.code = 6;
    cases.push(("stop 상태".into(), Verb::Stop, "상태", 6, f));
    let mut f = Fake::new(true);
    f.fail_at = Some("exists");
    f.code = 5;
    cases.push(("uninstall 서비스 있나".into(), Verb::Uninstall, "서비스 있나", 5, f));
    let mut f = Fake::new(true);
    f.running = true;
    f.fail_at = Some("delete");
    f.code = 1072;
    cases.push(("uninstall 지우기 표시".into(), Verb::Uninstall, "지우기 표시", 1072, f));
    let mut f = Fake::new(true);
    f.running = true;
    f.fail_at = Some("set_failure");
    f.code = 1061;
    cases.push(("uninstall 실패 동작 끄기".into(), Verb::Uninstall, "실패 동작 끄기", 1061, f));
    let mut f = Fake::new(true);
    f.fail_at = Some("delete");
    f.code = 1072;
    cases.push(("uninstall 지우기".into(), Verb::Uninstall, "지우기", 1072, f));
    let mut codes = vec![];
    for (name, verb, step, num, mut f) in cases {
        let r = match verb {
            Verb::Stop => stop(&mut f, DIR),
            Verb::Uninstall => uninstall(&mut f, DIR),
            Verb::Install => install(&mut f, DIR),
        };
        assert!(r.is_err(), "{name}: 실패 — {:?}", f.log);
        let code = verb_exit_code(verb, &r);
        assert_eq!(decode_exit(code), Some((verb, step_name(step), num, false)), "{name}: {code:#x}");
        codes.push((name, code));
    }
    let mut inst = Fake::new(true);
    inst.running = true;
    let r = install(&mut inst, DIR);
    codes.push(("install 멈추지 않음".into(), verb_exit_code(Verb::Install, &r)));
    assert_distinct(&codes);
    let scm = verb_exit_code(Verb::Install, &Err(Fail("SCM 열기", 5)));
    assert_eq!(decode_exit(scm), Some((Verb::Install, step_name("SCM 열기"), 5, false)), "SCM 열기 실패(관리자 아님 5 — D-K4): {scm:#x}");
}

/// 시험이 아는 단계 이름 전부(소스의 모든 실패 글자는 net5j-helper h2가 STEPS와 대조)
fn known_steps() -> Vec<String> {
    let mut v: Vec<String> = [
        "서비스가 멈추지 않음", "다시 설정", "만들기", "서비스 SD", "SID 종류", "특권", "실패 동작", "실패 깃발", "Parameters 읽기",
        "Parameters에 링크·하위 키", "Parameters 만들기", "Parameters SD", "Parameters 값 지우기", "WER 제외", "SD 꼴", "다시 읽기",
        "Security 링크", "Security 읽기", "Security SD", "시작", "서비스 있나", "상태", "지우기 표시", "실패 동작 끄기", "지우기", "SCM 열기",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    v.extend(tampers().iter().map(|(w, _)| format!("맞춰 보기: {w}")));
    v
}

#[test]
fn j4_g17_codes_avoid_the_exit_table_stay_positive_and_differ() {
    assert_eq!(verb_exit_code(Verb::Install, &Ok(Outcome::Done)), EXIT_OK, "긍정 전제: 성공 0 그대로");
    assert_eq!(verb_exit_code(Verb::Uninstall, &Ok(Outcome::Reboot)), EXIT_REBOOT, "긍정 전제: 제거 못 멈춤 3010 그대로");
    let known = known_steps();
    let mut nos = vec![];
    for s in &known {
        let n = step_no(s);
        assert!((1..=255).contains(&n), "단계 번호 1..=255: {s} = {n}");
        nos.push(n);
    }
    let mut sorted = nos.clone();
    sorted.sort();
    sorted.dedup();
    assert_eq!(sorted.len(), known.len(), "단계 번호가 서로 다름");
    assert!(STEPS.len() >= known.len() && STEPS.len() <= 255, "표 크기 {}", STEPS.len());
    let forbidden: [i32; 9] = [0, 1, 2, 3, 3010, 1602, 1603, 1641, 0xC000_0409u32 as i32];
    let samples = [0u32, 2, 5, 87, 183, 1060, 1072, 0xFFFF, 0x8007_0005];
    let mut all = std::collections::HashSet::new();
    let mut count = 0;
    for verb in [Verb::Install, Verb::Uninstall, Verb::Stop] {
        for s in STEPS {
            for n in samples {
                let c = fail_code(verb, step_no(s), n);
                assert!(!forbidden.contains(&c), "금지 값과 겹침: {verb:?} {s} {n:#x} → {c:#x}");
                assert!((1..=0x7FFF_FFFF).contains(&c), "양수 i32: {c:#x}");
                assert!(all.insert(c), "서로 다른 (동사, 단계, 번호)는 다른 코드: {verb:?} {s} {n:#x} → {c:#x}");
                count += 1;
            }
        }
    }
    assert!(count >= 3 * known.len() * samples.len(), "긍정 전제: 조합 수 {count}");
    let unknown = verb_exit_code(Verb::Install, &Err(Fail("표에 없는 이름", 5)));
    assert!(!forbidden.contains(&unknown) && unknown > 0, "모르는 이름도 실패 코드(0·1·3010 아님): {unknown:#x}");
}

#[test]
fn j5_d_k6_decode_round_trips_and_rejects_non_step_codes() {
    let mut seen = 0;
    for verb in [Verb::Install, Verb::Uninstall, Verb::Stop] {
        for s in STEPS {
            for n in [0u32, 5, 1072, 0xFFFF, 0x8007_0005] {
                let c = fail_code(verb, step_no(s), n);
                assert_eq!(decode_exit(c), Some((verb, *s, n & 0xFFFF, n > 0xFFFF)), "왕복: {verb:?} {s} {n:#x}");
                seen += 1;
            }
        }
    }
    assert!(seen >= 3 * 40 * 5, "긍정 전제: 왕복 수 {seen}");
    for c in [0, 1, 2, 3, 3010, 1603, -1, 0x1000_0005] {
        assert_eq!(decode_exit(c), None, "단계 코드가 아닌 값: {c:#x}");
    }
}
