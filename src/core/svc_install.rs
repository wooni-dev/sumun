//! [NET-5c] 등록 도우미의 차례(OS를 직접 부르지 않는다 — `SetupOs` 뒤의 실제 구현은 `svc_setup_win`).
//! 사례 docs/ai/net5-cases.md I7·I9·I13·I21·I25·I26, 결정 D-I6·D-I7·D-I11·D-I12·D-I14(NET-5c 계획).
//! - 설치: 이미 있으면 (돌면 멈춘 뒤) 다시 설정, 없으면 만들기 → SD·SID 종류·특권·실패 동작·깃발 → Parameters → WER → **다시 읽어 맞춰 봄** → 시작(맨 끝 한 번 — I9).
//!   어느 단계든 실패하면 이번 설치가 만든 등록·WER 값을 지우고 실패(D-I12). 이미 있던 등록은 지우지 않는다(I21 — 지움 표시 경쟁).
//! - 멈춤(업데이트 — D-I14)·제거: 15초 기다림 → (제거면 지우기 표시) → 실패 동작 끄기 → 서비스 PID 실행 파일이 설치 폴더 수집기일 때만 끝내기(D-I7).
//!   제거가 끝내 못 멈추면 다시 시작 필요(3010), 업데이트 멈춤은 실패.
//! - [NET-5i] 다시 읽어 맞춰 본 뒤 `Security` 키 주인·DACL을 수집기와 같은 판정으로 본다(net5i-cases, D-J1~D-J8). 틀림·링크·읽기 실패면 설치 실패.
//! - 제거 때 멈출 세션 이름은 지우기 전에 `LastSessions`를 읽어 `stop_names`(수집기 이름 규칙 — I26)로 거른 것만.
use crate::core::key_acl::{judge_sddl, Kind};
use crate::core::svc_plan::*;
use crate::core::trace_record::{SERVICE_PARAMETERS, VALUE_NAME};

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

/// [NET-5i] 관리자가 읽은 `Services\sumun-collector\Security` 키(D-J2·D-J3·D-J4)
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecurityKey {
    /// 링크를 따라가지 않고 열어도 없음(2)
    Missing,
    /// `SymbolicLinkValue`가 있는 링크 키
    Link,
    /// 주인·그룹·DACL 글자
    Sddl(String),
    /// 열기·링크 값 조회·보안 설명자 읽기 실패(오류 번호)
    Error(u32),
}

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
    /// [NET-5i] 설치 뒤 `Security` 키 읽기(D-J6 (다)). 기본은 없음(통과) — 기존 가짜 구현을 그대로 두려는 것이고,
    /// 실제 `WinSetup`은 반드시 덮어쓴다(시험 net5i-helper h1이 소스를, net5i_win이 실제 읽기 함수를 본다 — J14)
    fn security_key(&mut self) -> SecurityKey {
        SecurityKey::Missing
    }
}

/// [NET-5i] `Services\sumun-collector\Security` 경로 — 수집기 판정(`reg_store`)과 같은 규칙: Parameters 경로의 부모 + `\Security`(J18)
pub fn security_path() -> String {
    let parent = SERVICE_PARAMETERS.rsplit_once('\\').map(|(p, _)| p).unwrap_or(SERVICE_PARAMETERS);
    format!(r"{parent}\Security")
}

/// [NET-5i] 관리자가 읽은 Security 키 판정(net5i-cases J1~J4·J8·J15, D-J2~D-J4 (가)).
/// 글자는 수집기와 같은 `key_acl::judge_sddl(Kind::Security)`. 링크는 대상과 상관없이 실패, 진짜 없음(OPEN_LINK로도 2)만 통과,
/// 그 밖 읽기 실패는 **5도** 실패(관리자는 SCM 꼴을 늘 읽음 — 수집기의 "5 통과"와 반대). 실패에는 단계 이름·OS 번호만(SDDL 글자 0)
pub fn judge_security(s: &SecurityKey) -> Result<(), Fail> {
    match s {
        SecurityKey::Missing => Ok(()),
        SecurityKey::Link => Err(Fail("Security 링크", 0)),
        SecurityKey::Error(e) => Err(Fail("Security 읽기", *e)),
        SecurityKey::Sddl(t) => judge_sddl(Kind::Security, t).map_err(|_| Fail("Security SD", 0)),
    }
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

/// [NET-11] 다시 설정(업데이트)의 그룹 칸(net11-cases D-G1 (다)): 지금 그룹이 비었으면 None(NULL — 안 바꿈, 새 설치처럼 값을 만들지 않음),
/// 비지 않았거나 못 읽었으면 `""`(그룹 없음으로 되돌림 — G1). 읽기와 바꾸기 사이에 남은 그룹은 `matches` "그룹"이 잡음(G7)
pub fn reconfigure_group(current: Option<&str>) -> Option<&'static str> {
    match current {
        Some("") => None,
        _ => Some(""),
    }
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
    matches(&want, &got).map_err(|what| Fail(check_step(what), 0))?;
    // [NET-5i] 서비스가 못 보는 Security 쓰기(net5f T2)를 설치 순간 한 번 — 모든 설정 뒤·시작 앞(J5)
    judge_security(&os.security_key())?;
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

/// [NET-5j] 실패 단계 표(D-K2). 단계 번호 = 자리 + 1(0 = 표에 없음). **뒤에만 더한다** — 번호가 바뀌면 옛 코드를 잘못 읽는다.
/// 소스의 모든 실패 단계 글자(Fail 첫 칸)·맞춰 보기 15칸·`image_path` 오류·SCM 열기가 여기 있어야 한다(시험 net5j-helper h2)
pub const STEPS: &[&str] = &[
    "SCM 열기",
    "서비스 있나",
    "상태",
    "서비스가 멈추지 않음",
    "지우기 표시",
    "실패 동작 끄기",
    "지우기",
    "다시 설정",
    "만들기",
    "서비스 SD",
    "SID 종류",
    "특권",
    "실패 동작",
    "실패 깃발",
    "Parameters 읽기",
    "Parameters에 링크·하위 키",
    "Parameters 만들기",
    "Parameters SD",
    "Parameters 값 지우기",
    "WER 제외",
    "SD 꼴",
    "다시 읽기",
    "맞춰 보기: ImagePath",
    "맞춰 보기: 서비스 종류",
    "맞춰 보기: 시작 종류",
    "맞춰 보기: 오류 처리",
    "맞춰 보기: 계정",
    "맞춰 보기: 의존 서비스",
    "맞춰 보기: 그룹",
    "맞춰 보기: SID 종류",
    "맞춰 보기: 특권",
    "맞춰 보기: 실패 셈 간격",
    "맞춰 보기: 실패 동작",
    "맞춰 보기: 실패 명령",
    "맞춰 보기: 실패 깃발",
    "맞춰 보기: 서비스 SD",
    "맞춰 보기: Parameters SD",
    "Security 링크",
    "Security 읽기",
    "Security SD",
    "시작",
    "절대 드라이브 경로가 아님",
    "쓸 수 없는 글자",
    "빈·점 조각",
];

/// 고객 비트(Windows가 쓰지 않는 값 영역 — D-K1)
const CODE_BASE: u32 = 0x2000_0000;
/// Win32 번호가 16비트를 넘어 하위 16비트만 담았음
const CODE_WIDE: u32 = 0x1000_0000;

/// [NET-5j] 단계 이름 → 번호(1..=255, 표에 없으면 0)
pub fn step_no(what: &str) -> u32 {
    STEPS.iter().position(|s| *s == what).map(|i| i as u32 + 1).unwrap_or(0)
}

fn verb_no(v: Verb) -> u32 {
    match v {
        Verb::Install => 1,
        Verb::Uninstall => 2,
        Verb::Stop => 3,
    }
}

/// [NET-5j] 실패 종료 코드(D-K1): 고객 비트 | 넘침 | 동사 `<<24` | 단계 `<<16` | Win32 하위 16비트.
/// 모두 0x2000_0000..=0x3FFF_FFFF라 0·1·2·3·3010·1602·1603·1641·0xC0000409와 겹치지 않고 i32 양수(G17)
pub fn fail_code(verb: Verb, step: u32, win32: u32) -> i32 {
    let wide = if win32 > 0xFFFF { CODE_WIDE } else { 0 };
    (CODE_BASE | wide | (verb_no(verb) << 24) | ((step & 0xFF) << 16) | (win32 & 0xFFFF)) as i32
}

/// [NET-5j] 결과 → 도우미 종료 코드(D-I16을 D-G4 (가)로 바꿈): 성공 0, 다시 시작 필요 3010, 실패는 단계 코드
pub fn verb_exit_code(verb: Verb, r: &Result<Outcome, Fail>) -> i32 {
    match r {
        Ok(Outcome::Done) => EXIT_OK,
        Ok(Outcome::Reboot) => EXIT_REBOOT,
        Err(Fail(what, e)) => fail_code(verb, step_no(what), *e),
    }
}

/// [NET-5j] 사람이 읽기(D-K6): 단계 코드 → (동사, 단계 이름, Win32 하위 16비트, 넘침). 단계 코드가 아니면 None.
/// 도우미는 부르지 않는다(G14) — NET-5h 스크립트·문서 표용
pub fn decode_exit(code: i32) -> Option<(Verb, &'static str, u32, bool)> {
    let c = code as u32;
    if c & 0xE000_0000 != CODE_BASE {
        return None;
    }
    let verb = match (c >> 24) & 0xF {
        1 => Verb::Install,
        2 => Verb::Uninstall,
        3 => Verb::Stop,
        _ => return None,
    };
    let step = (c >> 16) & 0xFF;
    let name = STEPS.get((step as usize).checked_sub(1)?)?;
    Some((verb, name, c & 0xFFFF, c & CODE_WIDE != 0))
}

/// 맞춰 보기 칸 이름(`matches`) → 표의 "맞춰 보기: …"(설정 단계의 같은 이름과 구별 — D-K2)
fn check_step(what: &'static str) -> &'static str {
    STEPS.iter().copied().find(|s| s.strip_prefix("맞춰 보기: ") == Some(what)).unwrap_or(what)
}
