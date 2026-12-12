//! [NET-5c] 등록 도우미의 차례(OS를 직접 부르지 않는다 — `SetupOs` 뒤의 실제 구현은 `svc_setup_win`).
//! 사례 docs/ai/net5-cases.md I7·I9·I13·I21·I25·I26, 결정 D-I6·D-I7·D-I11·D-I12·D-I14(NET-5c 계획).
//! - 설치: 이미 있으면 (돌면 멈춘 뒤) 다시 설정, 없으면 만들기 → SD·SID 종류·특권·실패 동작·깃발 → Parameters → WER → **다시 읽어 맞춰 봄** → 시작(맨 끝 한 번 — I9).
//!   어느 단계든 실패하면 이번 설치가 만든 등록·WER 값을 지우고 실패(D-I12). 이미 있던 등록은 지우지 않는다(I21 — 지움 표시 경쟁).
//! - 멈춤(업데이트 — D-I14)·제거: 15초 기다림 → (제거면 지우기 표시) → 실패 동작 끄기 → 서비스 PID 실행 파일이 설치 폴더 수집기일 때만 끝내기(D-I7).
//!   제거가 끝내 못 멈추면 다시 시작 필요(3010), 업데이트 멈춤은 실패.
//! - 제거 때 멈출 세션 이름은 지우기 전에 `LastSessions`를 읽어 `stop_names`(수집기 이름 규칙 — I26)로 거른 것만.
use crate::core::svc_plan::*;
use crate::core::trace_record::VALUE_NAME;

/// 서비스 상태(SERVICE_STOPPED = 1)
pub const STOPPED: u32 = 1;
/// SC_ACTION_RESTART
pub const ACTION_RESTART: u32 = 1;

/// 다시 읽은 등록 값(설치 뒤 맞춰 보기 — I7·I9)
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Config {
    pub image_path: String,
    pub service_type: u32,
    pub start_type: u32,
    pub error_control: u32,
    pub account: String,
    pub dependencies: String,
    pub group: String,
    pub sid_type: u32,
    pub privileges: Vec<String>,
    pub failure_reset: u32,
    /// (동작 종류, 지연 ms)
    pub failure_actions: Vec<(u32, u32)>,
    pub failure_command: String,
    pub failure_noncrash: bool,
    pub service_sddl: String,
    pub params_sddl: String,
}

/// Parameters 키 상태
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ParamsState {
    pub exists: bool,
    pub link: bool,
    pub subkeys: u32,
    /// (이름, 형, 바이트)
    pub values: Vec<(String, u32, Vec<u8>)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Status {
    pub state: u32,
    pub pid: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Done,
    /// 제거: 멈추지 못해 지우기 표시만(D-I7 (나))
    Reboot,
}

/// 실패(무엇, OS 오류 번호)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fail(pub &'static str, pub u32);

/// 도우미가 OS에 하는 일. 오류는 Win32 오류 번호
pub trait SetupOs {
    fn exists(&mut self) -> Result<bool, u32>;
    fn create(&mut self, image_path: &str) -> Result<(), u32>;
    fn reconfigure(&mut self, image_path: &str) -> Result<(), u32>;
    fn set_sd(&mut self, sddl: &str) -> Result<(), u32>;
    fn set_sid_type(&mut self, t: u32) -> Result<(), u32>;
    fn set_privileges(&mut self, p: &[&str]) -> Result<(), u32>;
    /// 지연 목록이 비면 실패 동작 없음
    fn set_failure(&mut self, reset_secs: u32, delays_ms: &[u32]) -> Result<(), u32>;
    fn set_failure_flag(&mut self, on: bool) -> Result<(), u32>;
    fn params(&mut self) -> Result<ParamsState, u32>;
    fn params_create(&mut self, sddl: &str) -> Result<(), u32>;
    fn params_set_sd(&mut self, sddl: &str) -> Result<(), u32>;
    fn params_delete_value(&mut self, name: &str) -> Result<(), u32>;
    fn wer(&mut self, add: bool) -> Result<(), u32>;
    /// SDDL을 OS가 다시 쓰는 꼴로(다시 읽은 글자와 비교하려고)
    fn sddl_form(&mut self, sddl: &str) -> Result<String, u32>;
    fn read_back(&mut self) -> Result<Config, u32>;
    fn start(&mut self) -> Result<(), u32>;
    fn stop(&mut self) -> Result<(), u32>;
    fn status(&mut self) -> Result<Status, u32>;
    fn wait(&mut self, ms: u32);
    fn pid_exe(&mut self, pid: u32) -> Result<String, u32>;
    fn kill(&mut self, pid: u32) -> Result<(), u32>;
    fn delete(&mut self) -> Result<(), u32>;
    fn stop_session(&mut self, name: &str) -> Result<(), u32>;
}

/// 설치 폴더 → 다시 읽기 기대값
pub fn expected(dir: &str) -> Result<Config, Fail> {
    let image_path = image_path(dir).map_err(|e| Fail(e, 0))?;
    Ok(Config {
        image_path,
        service_type: SERVICE_TYPE,
        start_type: START_TYPE,
        error_control: ERROR_CONTROL,
        account: ACCOUNT.to_string(),
        dependencies: String::new(),
        group: String::new(),
        sid_type: SID_TYPE,
        privileges: REQUIRED_PRIVILEGES.iter().map(|s| s.to_string()).collect(),
        failure_reset: FAILURE_RESET_SECS,
        failure_actions: FAILURE_DELAYS_MS.iter().map(|d| (ACTION_RESTART, *d)).collect(),
        failure_command: String::new(),
        failure_noncrash: FAILURE_NONCRASH,
        service_sddl: service_sddl(),
        params_sddl: parameters_sddl(),
    })
}

fn sorted_lower(v: &[String]) -> Vec<String> {
    let mut v: Vec<String> = v.iter().map(|s| s.to_lowercase()).collect();
    v.sort();
    v
}

/// 다시 읽은 값이 기대와 같은가. 계정·특권 이름은 대소문자를 가리지 않고, 나머지는 글자·수 그대로
pub fn matches(want: &Config, got: &Config) -> Result<(), &'static str> {
    let checks: [(bool, &'static str); 15] = [
        (want.image_path == got.image_path, "ImagePath"),
        (want.service_type == got.service_type, "서비스 종류"),
        (want.start_type == got.start_type, "시작 종류"),
        (want.error_control == got.error_control, "오류 처리"),
        (want.account.eq_ignore_ascii_case(&got.account), "계정"),
        (want.dependencies == got.dependencies, "의존 서비스"),
        (want.group == got.group, "그룹"),
        (want.sid_type == got.sid_type, "SID 종류"),
        (sorted_lower(&want.privileges) == sorted_lower(&got.privileges), "특권"),
        (want.failure_reset == got.failure_reset, "실패 셈 간격"),
        (want.failure_actions == got.failure_actions, "실패 동작"),
        (want.failure_command == got.failure_command, "실패 명령"),
        (want.failure_noncrash == got.failure_noncrash, "실패 깃발"),
        (want.service_sddl == got.service_sddl, "서비스 SD"),
        (want.params_sddl == got.params_sddl, "Parameters SD"),
    ];
    match checks.iter().find(|(ok, _)| !ok) {
        Some((_, what)) => Err(*what),
        None => Ok(()),
    }
}

fn collector_exe(dir: &str) -> String {
    format!("{}\\{EXE_NAME}", dir.strip_suffix('\\').unwrap_or(dir))
}

fn stopped(os: &mut dyn SetupOs) -> Result<bool, Fail> {
    Ok(os.status().map_err(|e| Fail("상태", e))?.state == STOPPED)
}

fn wait_stopped(os: &mut dyn SetupOs, ms: u32) -> Result<bool, Fail> {
    let mut t = 0;
    while t < ms {
        os.wait(POLL_MS);
        t += POLL_MS;
        if stopped(os)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// 서비스를 멈춘다(D-I7 (가)). 멈췄으면 true. `mark_delete`(제거)면 15초 뒤 지우기 표시를 먼저 하고 `marked`에 남긴다
fn halt(os: &mut dyn SetupOs, exe: &str, mark_delete: bool, marked: &mut bool) -> Result<bool, Fail> {
    if stopped(os)? {
        return Ok(true);
    }
    // 이미 멈추는 중(1061)·멈춤(1062) 등은 아래 상태로 판단한다
    let _ = os.stop();
    if wait_stopped(os, STOP_WAIT_MS)? {
        return Ok(true);
    }
    if mark_delete {
        os.delete().map_err(|e| Fail("지우기 표시", e))?;
        *marked = true;
    }
    // SCM이 끝낸 프로세스를 "충돌"로 보고 되살리지 않게(I25)
    os.set_failure(0, &[]).map_err(|e| Fail("실패 동작 끄기", e))?;
    let s = os.status().map_err(|e| Fail("상태", e))?;
    if s.state == STOPPED {
        return Ok(true);
    }
    if s.pid != 0 {
        if let Ok(p) = os.pid_exe(s.pid) {
            if p.eq_ignore_ascii_case(exe) {
                let _ = os.kill(s.pid);
                return wait_stopped(os, KILL_WAIT_MS);
            }
        }
    }
    Ok(false)
}

/// 이미 있는 Parameters: 링크·하위 키면 거부, 아니면 SD를 덮어쓰고 규칙을 지나는 LastSessions 밖의 값은 지움. 없으면 SD를 주며 만듦(D-I11)
fn fix_params(os: &mut dyn SetupOs) -> Result<(), Fail> {
    let p = os.params().map_err(|e| Fail("Parameters 읽기", e))?;
    if p.link || p.subkeys > 0 {
        return Err(Fail("Parameters에 링크·하위 키", 0));
    }
    let sddl = parameters_sddl();
    if !p.exists {
        return os.params_create(&sddl).map_err(|e| Fail("Parameters 만들기", e));
    }
    os.params_set_sd(&sddl).map_err(|e| Fail("Parameters SD", e))?;
    for (name, ty, bytes) in &p.values {
        let keep = name.eq_ignore_ascii_case(VALUE_NAME) && !stop_names(*ty, bytes).is_empty();
        if !keep {
            os.params_delete_value(name).map_err(|e| Fail("Parameters 값 지우기", e))?;
        }
    }
    Ok(())
}

fn install_steps(os: &mut dyn SetupOs, dir: &str, existed: bool, created: &mut bool) -> Result<Outcome, Fail> {
    let mut want = expected(dir)?;
    if existed {
        let mut marked = false;
        if !halt(os, &collector_exe(dir), false, &mut marked)? {
            return Err(Fail("서비스가 멈추지 않음", 0));
        }
        os.reconfigure(&want.image_path).map_err(|e| Fail("다시 설정", e))?;
    } else {
        os.create(&want.image_path).map_err(|e| Fail("만들기", e))?;
        *created = true;
    }
    os.set_sd(&service_sddl()).map_err(|e| Fail("서비스 SD", e))?;
    os.set_sid_type(SID_TYPE).map_err(|e| Fail("SID 종류", e))?;
    os.set_privileges(REQUIRED_PRIVILEGES).map_err(|e| Fail("특권", e))?;
    os.set_failure(FAILURE_RESET_SECS, FAILURE_DELAYS_MS).map_err(|e| Fail("실패 동작", e))?;
    os.set_failure_flag(FAILURE_NONCRASH).map_err(|e| Fail("실패 깃발", e))?;
    fix_params(os)?;
    os.wer(true).map_err(|e| Fail("WER 제외", e))?;
    want.service_sddl = os.sddl_form(&want.service_sddl).map_err(|e| Fail("SD 꼴", e))?;
    want.params_sddl = os.sddl_form(&want.params_sddl).map_err(|e| Fail("SD 꼴", e))?;
    let got = os.read_back().map_err(|e| Fail("다시 읽기", e))?;
    matches(&want, &got).map_err(|what| Fail(what, 0))?;
    os.start().map_err(|e| Fail("시작", e))?;
    Ok(Outcome::Done)
}

/// 설치(새로 또는 업데이트 — D-I6 (가))
pub fn install(os: &mut dyn SetupOs, dir: &str) -> Result<Outcome, Fail> {
    expected(dir)?;
    let existed = os.exists().map_err(|e| Fail("서비스 있나", e))?;
    let mut created = false;
    let r = install_steps(os, dir, existed, &mut created);
    if r.is_err() && created {
        // 이번 설치가 만든 것만 되돌림(D-I12). 지우면 Parameters도 함께 사라진다 [추측: SCM이 서비스 키를 지움 — NET-5d]
        let _ = os.wer(false);
        let _ = os.delete();
    }
    r
}

/// 업데이트 전 멈춤(D-I14). 등록이 없으면 할 일 없음, 끝내 못 멈추면 실패
pub fn stop(os: &mut dyn SetupOs, dir: &str) -> Result<Outcome, Fail> {
    expected(dir)?;
    if !os.exists().map_err(|e| Fail("서비스 있나", e))? {
        return Ok(Outcome::Done);
    }
    let mut marked = false;
    if halt(os, &collector_exe(dir), false, &mut marked)? {
        Ok(Outcome::Done)
    } else {
        Err(Fail("서비스가 멈추지 않음", 0))
    }
}

/// 제거(D-I7·D-I10·D-I13 — 업데이트 표시와 상관없이 같은 차례)
pub fn uninstall(os: &mut dyn SetupOs, dir: &str) -> Result<Outcome, Fail> {
    expected(dir)?;
    if !os.exists().map_err(|e| Fail("서비스 있나", e))? {
        let _ = os.wer(false);
        return Ok(Outcome::Done);
    }
    let names = match os.params() {
        Ok(p) => p.values.iter().find(|v| v.0.eq_ignore_ascii_case(VALUE_NAME)).map(|v| stop_names(v.1, &v.2)).unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    let mut marked = false;
    let done = halt(os, &collector_exe(dir), true, &mut marked)?;
    if !marked {
        os.delete().map_err(|e| Fail("지우기", e))?;
    }
    for n in &names {
        let _ = os.stop_session(n);
    }
    let _ = os.wer(false);
    Ok(if done { Outcome::Done } else { Outcome::Reboot })
}

/// 결과 → 도우미 종료 코드(D-I16)
pub fn exit_code(r: &Result<Outcome, Fail>) -> i32 {
    match r {
        Ok(Outcome::Done) => EXIT_OK,
        Ok(Outcome::Reboot) => EXIT_REBOOT,
        Err(_) => EXIT_FAIL,
    }
}
