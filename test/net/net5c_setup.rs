// [NET-5c] 등록 도우미 차례(가짜 OS — 호출 기록으로 차례·실패 처리를 본다).
// 사례 docs/ai/net5-cases.md I7·I9·I13·I21·I25·I26, I1·I2·I5의 도우미 몫(location_ok), I19(동사).
// 결정 D-I6·D-I7·D-I11(링크·하위 키는 거부 — NET-5c 계획 O93)·D-I12·D-I14·D-I16. "없다" 단언 앞에 긍정 전제(O30).
use sumun::core::svc_install::{decode_exit, expected, install, matches, stop, uninstall, Config, Fail, Outcome, ParamsState, SetupOs, Status, ACTION_RESTART, STOPPED, verb_exit_code};
use sumun::core::svc_plan::{
    location_ok, parameters_sddl, parse_verb, service_sddl, Verb, ACCOUNT, ERROR_CONTROL, EXIT_OK, EXIT_REBOOT, FAILURE_DELAYS_MS, FAILURE_RESET_SECS,
    REQUIRED_PRIVILEGES, SERVICE_TYPE, SID_TYPE, START_TYPE, STOP_WAIT_MS,
};
use sumun::core::trace_record::{encode_value, REG_MULTI_SZ, VALUE_NAME};

const DIR: &str = r"C:\Program Files\sumun";
const EXE: &str = r"C:\Program Files\sumun\sumun-collector.exe";
const IMAGE: &str = r#""C:\Program Files\sumun\sumun-collector.exe""#;
const RUNNING: u32 = 4;
const REG_SZ: u32 = 1;

#[derive(Default)]
struct Fake {
    log: Vec<String>,
    exists: bool,
    fail_at: Option<&'static str>,
    fail_code: u32,
    params: ParamsState,
    params_fail: bool,
    tamper: Option<fn(&mut Config)>,
    running: bool,
    pid: u32,
    /// stop() 뒤 이만큼 기다리면 멈춤(None = 멈추지 않음)
    stop_ms: Option<u32>,
    stop_called_at: Option<u32>,
    kill_works: bool,
    exe_of_pid: String,
    elapsed: u32,
    // 설정된 값(다시 읽기에 씀)
    image: String,
    sd: String,
    sid_type: u32,
    privs: Vec<String>,
    failure: (u32, Vec<u32>),
    flag: bool,
    params_sd: String,
}

impl Fake {
    fn new() -> Fake {
        Fake { fail_code: 87, pid: 4321, exe_of_pid: EXE.to_string(), ..Default::default() }
    }
    fn call(&mut self, name: &'static str, arg: String) -> Result<(), u32> {
        self.log.push(if arg.is_empty() { name.to_string() } else { format!("{name}:{arg}") });
        if self.fail_at == Some(name) {
            return Err(self.fail_code);
        }
        Ok(())
    }
    fn tick(&mut self) {
        if let (Some(at), Some(ms)) = (self.stop_called_at, self.stop_ms) {
            if self.elapsed >= at + ms {
                self.running = false;
            }
        }
    }
}

impl SetupOs for Fake {
    fn exists(&mut self) -> Result<bool, u32> {
        self.call("exists", String::new())?;
        Ok(self.exists)
    }
    fn create(&mut self, image_path: &str) -> Result<(), u32> {
        self.call("create", image_path.to_string())?;
        self.exists = true;
        self.image = image_path.to_string();
        Ok(())
    }
    fn reconfigure(&mut self, image_path: &str) -> Result<(), u32> {
        self.call("reconfigure", image_path.to_string())?;
        self.image = image_path.to_string();
        Ok(())
    }
    fn set_sd(&mut self, sddl: &str) -> Result<(), u32> {
        self.call("set_sd", sddl.to_string())?;
        self.sd = sddl.to_string();
        Ok(())
    }
    fn set_sid_type(&mut self, t: u32) -> Result<(), u32> {
        self.call("set_sid_type", t.to_string())?;
        self.sid_type = t;
        Ok(())
    }
    fn set_privileges(&mut self, p: &[&str]) -> Result<(), u32> {
        self.call("set_privileges", p.join(","))?;
        self.privs = p.iter().map(|s| s.to_string()).collect();
        Ok(())
    }
    fn set_failure(&mut self, reset_secs: u32, delays_ms: &[u32]) -> Result<(), u32> {
        self.call("set_failure", format!("{reset_secs}/{delays_ms:?}"))?;
        self.failure = (reset_secs, delays_ms.to_vec());
        Ok(())
    }
    fn set_failure_flag(&mut self, on: bool) -> Result<(), u32> {
        self.call("set_failure_flag", on.to_string())?;
        self.flag = on;
        Ok(())
    }
    fn params(&mut self) -> Result<ParamsState, u32> {
        self.call("params", String::new())?;
        if self.params_fail {
            return Err(2);
        }
        Ok(self.params.clone())
    }
    fn params_create(&mut self, sddl: &str) -> Result<(), u32> {
        self.call("params_create", sddl.to_string())?;
        self.params.exists = true;
        self.params_sd = sddl.to_string();
        Ok(())
    }
    fn params_set_sd(&mut self, sddl: &str) -> Result<(), u32> {
        self.call("params_set_sd", sddl.to_string())?;
        self.params_sd = sddl.to_string();
        Ok(())
    }
    fn params_delete_value(&mut self, name: &str) -> Result<(), u32> {
        self.call("params_delete_value", name.to_string())?;
        self.params.values.retain(|v| v.0 != name);
        Ok(())
    }
    fn wer(&mut self, add: bool) -> Result<(), u32> {
        self.call(if add { "wer+" } else { "wer-" }, String::new())
    }
    fn sddl_form(&mut self, sddl: &str) -> Result<String, u32> {
        Ok(sddl.to_string())
    }
    fn read_back(&mut self) -> Result<Config, u32> {
        self.call("read_back", String::new())?;
        let mut c = Config {
            image_path: self.image.clone(),
            service_type: SERVICE_TYPE,
            start_type: START_TYPE,
            error_control: ERROR_CONTROL,
            account: ACCOUNT.to_string(),
            dependencies: String::new(),
            group: String::new(),
            sid_type: self.sid_type,
            privileges: self.privs.clone(),
            failure_reset: self.failure.0,
            failure_actions: self.failure.1.iter().map(|d| (ACTION_RESTART, *d)).collect(),
            failure_command: String::new(),
            failure_noncrash: self.flag,
            service_sddl: self.sd.clone(),
            params_sddl: self.params_sd.clone(),
        };
        if let Some(t) = self.tamper {
            t(&mut c);
        }
        Ok(c)
    }
    fn start(&mut self) -> Result<(), u32> {
        self.call("start", String::new())?;
        self.running = true;
        Ok(())
    }
    fn stop(&mut self) -> Result<(), u32> {
        self.call("stop", String::new())?;
        if self.stop_called_at.is_none() {
            self.stop_called_at = Some(self.elapsed);
        }
        Ok(())
    }
    fn status(&mut self) -> Result<Status, u32> {
        self.call("status", String::new())?;
        self.tick();
        Ok(if self.running { Status { state: RUNNING, pid: self.pid } } else { Status { state: STOPPED, pid: 0 } })
    }
    fn wait(&mut self, ms: u32) {
        self.log.push(format!("wait:{ms}"));
        self.elapsed += ms;
    }
    fn pid_exe(&mut self, pid: u32) -> Result<String, u32> {
        self.call("pid_exe", pid.to_string())?;
        Ok(self.exe_of_pid.clone())
    }
    fn kill(&mut self, pid: u32) -> Result<(), u32> {
        self.call("kill", pid.to_string())?;
        if self.kill_works {
            self.running = false;
        }
        Ok(())
    }
    fn delete(&mut self) -> Result<(), u32> {
        self.call("delete", String::new())?;
        Ok(())
    }
    fn stop_session(&mut self, name: &str) -> Result<(), u32> {
        self.call("stop_session", name.to_string())
    }
}

fn names(f: &Fake) -> Vec<&str> {
    f.log.iter().map(|s| s.split(':').next().unwrap()).filter(|s| *s != "wait").collect()
}
fn count(f: &Fake, name: &str) -> usize {
    names(f).iter().filter(|n| **n == name).count()
}
fn pos(f: &Fake, name: &str) -> Option<usize> {
    names(f).iter().position(|n| *n == name)
}
fn last_pos(f: &Fake, name: &str) -> Option<usize> {
    names(f).iter().rposition(|n| *n == name)
}
fn has(f: &Fake, entry: &str) -> bool {
    f.log.iter().any(|s| s == entry)
}
fn waited_before(f: &Fake, name: &str) -> u32 {
    let mut t = 0;
    for s in &f.log {
        if s.split(':').next() == Some(name) {
            return t;
        }
        if let Some(ms) = s.strip_prefix("wait:") {
            t += ms.parse::<u32>().unwrap();
        }
    }
    t
}
fn multi(v: &[&str]) -> Vec<u8> {
    encode_value(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>())
}

#[test]
fn s1_i9_new_install_sets_everything_then_starts_once_at_the_end() {
    let mut f = Fake::new();
    let r = install(&mut f, DIR);
    assert_eq!(r, Ok(Outcome::Done), "긍정 전제: 새 설치 성공 — 기록 {:?}", f.log);
    assert_eq!(verb_exit_code(Verb::Install, &r), EXIT_OK);
    assert!(has(&f, &format!("create:{IMAGE}")), "ImagePath는 따옴표 경로(I6): {:?}", f.log);
    assert!(has(&f, &format!("set_sd:{}", service_sddl())), "서비스 SD(D-I2)");
    assert!(has(&f, &format!("set_sid_type:{SID_TYPE}")));
    assert!(has(&f, &format!("set_privileges:{}", REQUIRED_PRIVILEGES.join(","))));
    assert!(has(&f, &format!("set_failure:{FAILURE_RESET_SECS}/{FAILURE_DELAYS_MS:?}")), "실패 동작(D-I3)");
    assert!(has(&f, "set_failure_flag:false"), "NONCRASH FALSE(C26)");
    assert!(has(&f, &format!("params_create:{}", parameters_sddl())), "Parameters를 SD와 함께 만듦(D-I11)");
    assert_eq!(count(&f, "start"), 1, "시작 1번");
    let start = pos(&f, "start").unwrap();
    assert_eq!(start, names(&f).len() - 1, "시작이 마지막 호출: {:?}", f.log);
    for step in ["create", "set_sd", "set_sid_type", "set_privileges", "set_failure", "set_failure_flag", "params_create", "wer+", "read_back"] {
        let p = pos(&f, step).unwrap_or_else(|| panic!("{step} 호출 있음: {:?}", f.log));
        assert!(p < start, "{step}는 시작 앞(I9 ⓑ)");
    }
    assert!(pos(&f, "read_back").unwrap() > last_pos(&f, "wer+").unwrap(), "다시 읽기는 모든 설정 뒤");
    assert_eq!(count(&f, "delete"), 0);
    assert_eq!(count(&f, "reconfigure"), 0, "새 설치는 만들기");
}

#[test]
fn s2_i9_d_i12_failure_at_any_step_never_starts_and_removes_what_this_install_created() {
    for step in ["create", "set_sd", "set_sid_type", "set_privileges", "set_failure", "set_failure_flag", "params", "params_create", "wer+", "read_back", "start"] {
        let mut f = Fake::new();
        f.fail_at = Some(step);
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "{step} 실패 → 설치 실패: {:?}", f.log);
        // [NET-5j] 원래 기대 "종료 코드 1"(D-I16) → 그 단계를 담은 코드(D-G4 (가) — 실패 단계를 알 수 없어 K-D2 진단 불가, O93)
        let code = verb_exit_code(Verb::Install, &r);
        let what = r.as_ref().unwrap_err().0;
        assert_eq!(decode_exit(code).map(|d| (d.0, d.1)), Some((Verb::Install, what)), "{step}: 종료 코드 {code:#x}이 실패 단계({what})를 담음");
        if step != "start" {
            assert_eq!(count(&f, "start"), 0, "{step} 실패 → 시작 0: {:?}", f.log);
        }
        if step == "create" {
            assert_eq!(count(&f, "delete"), 0, "만들지 못했으면 지울 것도 없음");
        } else {
            assert_eq!(count(&f, "delete"), 1, "{step} 실패 → 이번에 만든 등록 지우기 1번: {:?}", f.log);
            assert!(pos(&f, "delete").unwrap() > pos(&f, step).unwrap(), "{step}: 지우기는 실패 뒤");
        }
        if matches!(step, "read_back" | "start") {
            assert_eq!(count(&f, "wer-"), 1, "{step}: 더한 WER 제외 값도 되돌림");
        }
    }
}

#[test]
fn s3_d_i6_existing_service_is_reconfigured_not_recreated_and_stopped_first_if_running() {
    let mut f = Fake::new();
    f.exists = true;
    let r = install(&mut f, DIR);
    assert_eq!(r, Ok(Outcome::Done), "긍정 전제: 이미 있는 등록 다시 적용 — {:?}", f.log);
    assert!(has(&f, &format!("reconfigure:{IMAGE}")), "다시 설정(ChangeServiceConfig — D-I6 (가))");
    assert_eq!(count(&f, "create"), 0);
    assert_eq!(count(&f, "delete"), 0, "지우고 다시 만들지 않음(I21)");
    assert_eq!(pos(&f, "start"), Some(names(&f).len() - 1), "시작이 마지막");

    let mut f = Fake::new();
    f.exists = true;
    f.fail_at = Some("set_privileges");
    assert!(install(&mut f, DIR).is_err());
    assert_eq!(count(&f, "delete"), 0, "이번 설치가 만든 것이 아니면 지우지 않음");
    assert_eq!(count(&f, "start"), 0);

    // 같은 판 다시 설치: 돌고 있으면 먼저 멈춘 뒤 다시 설정
    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.stop_ms = Some(1_000);
    assert_eq!(install(&mut f, DIR), Ok(Outcome::Done), "{:?}", f.log);
    assert!(pos(&f, "stop").unwrap() < pos(&f, "reconfigure").unwrap(), "멈춤이 다시 설정 앞: {:?}", f.log);
    assert!(waited_before(&f, "reconfigure") >= 1_000, "멈춤 확인 뒤 다시 설정");
    assert_eq!(count(&f, "kill"), 0, "제때 멈추면 끝내기 0");
}

#[test]
fn s4_i7_read_back_that_differs_from_the_plan_fails_the_install() {
    let tampers: [(&str, fn(&mut Config)); 7] = [
        ("특권 더함", |c| c.privileges.push("SeImpersonatePrivilege".into())),
        ("계정", |c| c.account = "LocalSystem".into()),
        ("실패 명령", |c| c.failure_command = r"C:\x.exe".into()),
        ("서비스 SD", |c| c.service_sddl = "D:(A;;GA;;;WD)".into()),
        ("대화형 플래그", |c| c.service_type = 0x110),
        ("의존 서비스", |c| c.dependencies = "Tcpip".into()),
        ("Parameters SD", |c| c.params_sddl = "D:(A;;KA;;;WD)".into()),
    ];
    for (what, t) in tampers {
        let mut f = Fake::new();
        f.tamper = Some(t);
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "{what}이 다르면 실패: {:?}", f.log);
        assert_eq!(count(&f, "start"), 0, "{what}: 시작 0");
        assert_eq!(count(&f, "delete"), 1, "{what}: 이번에 만든 등록 지움");
    }
    let want = expected(DIR).expect("기대값");
    assert_eq!(want.image_path, IMAGE);
    assert_eq!(want.privileges, REQUIRED_PRIVILEGES.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    assert_eq!(want.failure_actions, FAILURE_DELAYS_MS.iter().map(|d| (ACTION_RESTART, *d)).collect::<Vec<_>>());
    assert_eq!(matches(&want, &want), Ok(()), "긍정 전제: 같으면 통과");
    let mut lower = want.clone();
    lower.account = ACCOUNT.to_lowercase();
    assert_eq!(matches(&want, &lower), Ok(()), "계정 이름은 대소문자를 가리지 않음");
    assert!(expected(r"C:\Program Files\..\x").is_err(), "이상한 폴더는 기대값부터 거부");
}

#[test]
fn s5_i21_marked_for_delete_1072_fails_without_claiming_success() {
    let mut f = Fake::new();
    f.fail_at = Some("create");
    f.fail_code = 1072;
    let r = install(&mut f, DIR);
    assert_eq!(r.as_ref().map_err(|e| e.1), Err(1072), "만들기 1072 → 실패(번호 그대로): {:?}", f.log);
    assert_eq!(decode_exit(verb_exit_code(Verb::Install, &r)), Some((Verb::Install, "만들기", 1072, false)), "종료 코드에 만들기·1072(NET-5j — 원래 기대 1)");
    assert_eq!(count(&f, "start"), 0);

    let mut f = Fake::new();
    f.exists = true;
    f.fail_at = Some("reconfigure");
    f.fail_code = 1072;
    let r = install(&mut f, DIR);
    assert_eq!(r.as_ref().map_err(|e| e.1), Err(1072));
    assert_eq!(count(&f, "start"), 0);
    assert_eq!(count(&f, "delete"), 0);
}

#[test]
fn s6_i13_existing_parameters_key_is_rechecked_link_or_subkey_is_refused() {
    for (what, link, subkeys) in [("링크", true, 0), ("하위 키", false, 1)] {
        let mut f = Fake::new();
        f.params = ParamsState { exists: true, link, subkeys, values: vec![] };
        let r = install(&mut f, DIR);
        assert!(r.is_err(), "{what} 있는 Parameters → 거부: {:?}", f.log);
        assert_eq!(count(&f, "params_set_sd") + count(&f, "params_create"), 0, "{what}: 키를 건드리지 않음");
        assert_eq!(count(&f, "start"), 0);
        assert_eq!(count(&f, "delete"), 1, "{what}: 이번에 만든 등록 지움");
    }
    let good = multi(&["sumun-collector-12-deadbeef"]);
    let mut f = Fake::new();
    f.params = ParamsState {
        exists: true,
        link: false,
        subkeys: 0,
        values: vec![(VALUE_NAME.into(), REG_MULTI_SZ, good.clone()), ("Other".into(), REG_SZ, vec![b'x', 0, 0, 0])],
    };
    assert_eq!(install(&mut f, DIR), Ok(Outcome::Done), "긍정 전제: 보통 키는 다시 맞춤 — {:?}", f.log);
    assert!(has(&f, &format!("params_set_sd:{}", parameters_sddl())), "SD만 덮어씀(D-I11)");
    assert_eq!(count(&f, "params_create"), 0);
    assert!(has(&f, "params_delete_value:Other"), "다른 값은 지움(I13 — LastSessions 하나 이하)");
    assert!(!has(&f, &format!("params_delete_value:{VALUE_NAME}")), "규칙을 지나는 LastSessions는 둠(R20 — 남은 세션 이름)");

    for (what, ty, bytes) in [("REG_SZ", REG_SZ, good.clone()), ("남의 이름", REG_MULTI_SZ, multi(&["EventLog-System"]))] {
        let mut f = Fake::new();
        f.params = ParamsState { exists: true, link: false, subkeys: 0, values: vec![(VALUE_NAME.into(), ty, bytes)] };
        assert_eq!(install(&mut f, DIR), Ok(Outcome::Done), "{what}");
        assert!(has(&f, &format!("params_delete_value:{VALUE_NAME}")), "{what} LastSessions는 지움");
    }
}

#[test]
fn s7_d_i14_d_i7_update_stop_waits_then_kills_only_the_installed_collector_and_fails_if_still_running() {
    let mut f = Fake::new();
    assert_eq!(stop(&mut f, DIR), Ok(Outcome::Done), "등록 없음 → 할 일 없음");
    assert_eq!(count(&f, "stop"), 0);

    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.stop_ms = Some(2_000);
    assert_eq!(stop(&mut f, DIR), Ok(Outcome::Done), "긍정 전제: 제때 멈춤 — {:?}", f.log);
    assert_eq!(count(&f, "kill") + count(&f, "set_failure") + count(&f, "delete"), 0, "끝내기·실패 동작 끄기·지우기 0");
    assert!(f.elapsed <= STOP_WAIT_MS, "멈추면 더 기다리지 않음");

    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.kill_works = true;
    assert_eq!(stop(&mut f, DIR), Ok(Outcome::Done), "끝내서 멈춤: {:?}", f.log);
    assert!(waited_before(&f, "set_failure") >= STOP_WAIT_MS, "15초 기다린 뒤에야 다음 단계");
    assert!(has(&f, "set_failure:0/[]"), "실패 동작 끄기(SCM이 되살리지 않게 — I25)");
    let (sf, pe, k) = (pos(&f, "set_failure").unwrap(), pos(&f, "pid_exe").unwrap(), pos(&f, "kill").unwrap());
    assert!(sf < pe && pe < k, "실패 동작 끄기 → PID 실행 파일 확인 → 끝내기: {:?}", f.log);
    assert!(has(&f, "kill:4321"), "서비스 PID를 끝냄");
    assert_eq!(count(&f, "delete"), 0, "업데이트 멈춤은 등록을 지우지 않음");

    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    let r = stop(&mut f, DIR);
    assert!(r.is_err(), "끝내도 남으면 업데이트 실패(D-I7 — 옛 파일로 성공하지 않음)");
    assert_eq!(decode_exit(verb_exit_code(Verb::Stop, &r)), Some((Verb::Stop, "서비스가 멈추지 않음", 0, false)), "종료 코드에 stop·멈추지 않음(NET-5j — 원래 기대 1)");

    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.kill_works = true;
    f.exe_of_pid = r"C:\Windows\System32\svchost.exe".into();
    assert!(stop(&mut f, DIR).is_err(), "PID가 다른 프로그램이면 실패");
    assert_eq!(count(&f, "kill"), 0, "PID 실행 파일이 설치 폴더 수집기가 아니면 끝내기 0(H9)");
}

#[test]
fn s8_d_i10_uninstall_reads_names_first_stops_deletes_then_stops_only_valid_sessions() {
    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.stop_ms = Some(1_000);
    f.params = ParamsState { exists: true, link: false, subkeys: 0, values: vec![(VALUE_NAME.into(), REG_MULTI_SZ, multi(&["sumun-collector-12-deadbeef"]))] };
    let r = uninstall(&mut f, DIR);
    assert_eq!(r, Ok(Outcome::Done), "{:?}", f.log);
    assert_eq!(verb_exit_code(Verb::Uninstall, &r), EXIT_OK);
    assert!(pos(&f, "params").unwrap() < pos(&f, "delete").unwrap(), "이름은 지우기 전에 읽음(지우면 키도 사라짐)");
    assert!(waited_before(&f, "delete") >= 1_000, "멈춤 확인 뒤 지우기");
    assert_eq!(count(&f, "delete"), 1);
    assert_eq!(f.log.iter().filter(|s| s.starts_with("stop_session:")).collect::<Vec<_>>(), vec!["stop_session:sumun-collector-12-deadbeef"], "긍정 전제: 올바른 이름 1번");
    assert!(pos(&f, "stop_session").unwrap() > pos(&f, "delete").unwrap(), "세션은 서비스가 멈춘 뒤");
    assert_eq!(count(&f, "wer-"), 1, "WER 제외 값 지움");
    assert_eq!(count(&f, "kill") + count(&f, "set_failure"), 0, "정상 멈춤이면 끝내기 0");

    let mut f = Fake::new();
    assert_eq!(uninstall(&mut f, DIR), Ok(Outcome::Done), "등록 없음 → 성공");
    assert_eq!(count(&f, "delete"), 0);
}

#[test]
fn s9_i25_uninstall_that_cannot_stop_marks_delete_disables_restart_then_kills_or_asks_reboot() {
    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    let r = uninstall(&mut f, DIR);
    assert_eq!(r, Ok(Outcome::Reboot), "끝내도 남음 → 다시 시작 필요: {:?}", f.log);
    assert_eq!(verb_exit_code(Verb::Uninstall, &r), EXIT_REBOOT);
    assert!(waited_before(&f, "delete") >= STOP_WAIT_MS, "15초 기다린 뒤");
    let (d, sf, pe, k) = (pos(&f, "delete").unwrap(), pos(&f, "set_failure").unwrap(), pos(&f, "pid_exe").unwrap(), pos(&f, "kill").unwrap());
    assert!(d < sf && sf < pe && pe < k, "지우기 표시 → 실패 동작 끄기 → PID 확인 → 끝내기(D-I7): {:?}", f.log);
    assert_eq!(count(&f, "delete"), 1, "지우기는 한 번");

    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.kill_works = true;
    assert_eq!(uninstall(&mut f, DIR), Ok(Outcome::Done), "끝내서 멈추면 성공");

    let mut f = Fake::new();
    f.exists = true;
    f.running = true;
    f.kill_works = true;
    f.exe_of_pid = r"C:\Users\Public\sumun-collector.exe".into();
    assert_eq!(uninstall(&mut f, DIR), Ok(Outcome::Reboot));
    assert_eq!(count(&f, "kill"), 0, "다른 파일이면 끝내기 0");
}

#[test]
fn s10_i26_uninstall_never_stops_sessions_from_an_untrusted_value() {
    let bad: [(&str, u32, Vec<u8>); 3] = [
        ("남의 이름", REG_MULTI_SZ, multi(&["EventLog-System"])),
        ("섞임", REG_MULTI_SZ, multi(&["sumun-collector-12-deadbeef", "DiagLog"])),
        ("REG_SZ", REG_SZ, multi(&["sumun-collector-12-deadbeef"])),
    ];
    for (what, ty, bytes) in bad {
        let mut f = Fake::new();
        f.exists = true;
        f.params = ParamsState { exists: true, link: false, subkeys: 0, values: vec![(VALUE_NAME.into(), ty, bytes)] };
        assert_eq!(uninstall(&mut f, DIR), Ok(Outcome::Done), "{what}: 제거는 계속");
        assert_eq!(count(&f, "stop_session"), 0, "{what}: 세션 멈춤 0");
        assert_eq!(count(&f, "delete"), 1, "{what}: 등록은 지움");
    }
    let mut f = Fake::new();
    f.exists = true;
    f.params_fail = true;
    assert_eq!(uninstall(&mut f, DIR), Ok(Outcome::Done), "Parameters를 못 읽어도 제거");
    assert_eq!(count(&f, "stop_session"), 0);
    assert_eq!(count(&f, "delete"), 1);
}

#[test]
fn s11_i1_i2_i5_helper_location_must_be_the_default_folder_final_path() {
    let pf = r"C:\Program Files";
    for ok in [r"C:\Program Files\sumun", r"\\?\C:\Program Files\sumun", r"c:\program files\SUMUN", r"C:\Program Files\sumun\"] {
        assert!(location_ok(ok, pf), "같은 곳: {ok}");
    }
    assert!(location_ok(r"C:\Program Files\sumun", r"C:\Program Files\"), "Program Files 끝 \\");
    assert!(location_ok(r"\\?\C:\Program Files\sumun", r"\\?\C:\Program Files"));
    for bad in [
        r"C:\Users\Public\sumun",
        r"D:\sumun",
        r"C:\sumun",
        r"C:\Program Files\sumun\sub",
        r"C:\Program Files\sumun2",
        r"C:\Program Files\..\Users\Public\sumun",
        r"C:\Program Files\sumun\.",
        r"C:\PROGRA~1\sumun",
        r"\\?\UNC\server\share\sumun",
        r"\\server\share\sumun",
        "",
    ] {
        assert!(!location_ok(bad, pf), "거부: {bad:?}");
    }
    assert!(!location_ok(r"C:\Program Files\sumun", ""), "Program Files를 모르면 거부");
}

#[test]
fn s12_d_i14_helper_verbs_include_stop() {
    let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert_eq!(parse_verb(&a(&["sumun-svc.exe", "stop"])), Ok(Verb::Stop));
    assert_eq!(parse_verb(&a(&["sumun-svc.exe", "install"])), Ok(Verb::Install), "긍정 전제");
    for bad in [&["sumun-svc.exe", "Stop"][..], &["sumun-svc.exe", "stop", "now"][..], &["sumun-svc.exe", "/stop"][..]] {
        assert!(parse_verb(&a(bad)).is_err(), "거부: {bad:?}");
    }
    let c = verb_exit_code(Verb::Stop, &Err(Fail("x", 5)));
    assert!(![EXIT_OK, 1, 2, 3, EXIT_REBOOT].contains(&c), "실패는 0·1·2·3·3010이 아님(NET-5j — 원래 기대 1): {c:#x}");
}
