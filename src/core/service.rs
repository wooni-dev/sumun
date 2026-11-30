//! [NET-3c] 수집기를 Windows 서비스로 — 판정과 차례(OS를 부르지 않는다. Windows 쪽은 `svc_win`).
//! 사례 docs/ai/net3c-cases.md C1~C11·C20~C26, net3b-cases B25~B29·B32. 결정 D-B7·D-B8·D-B10, D-C1·D-C3·D-C8·D-C9·D-C10.
//! - 판정 입력은 **토큰 사실과 ServiceMain 인자뿐**이다. 환경 변수·argv[0]·부모 PID·세션 번호는 남이 바꿀 수 있어 쓰지 않는다(C3).
//! - 차례: START_PENDING → 인자 → 토큰 → 보호(DACL) → 지난 세션 정리(NET-3e) → 파이프 → RUNNING. 확인 하나라도 실패하면 그 뒤 일 0번,
//!   STOPPED + 1066 + 정한 번호(다시 시작 대상 아님 — D-C9).
//! - 제어 처리기는 신호만 켜고 바로 돌아온다(잠금을 기다리지 않음 — C7). 받는 제어는 STOP·SHUTDOWN뿐(D-C3).
use std::sync::{Arc, Condvar, Mutex};

pub const SERVICE_NAME: &str = "sumun-collector";
/// `sc showsid sumun-collector`(이름 대소문자 무시 — J11). SCM만 토큰에 넣는다
pub const SERVICE_SID: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
pub const LOCAL_SERVICE: &str = "S-1-5-19";
/// D-C10 (가): 관리자 실측에서 꼭 필요한 것이 나오면 그것만 더한다
pub const ALLOWED_PRIVILEGES: &[&str] = &["SeChangeNotifyPrivilege"];
pub const SE_GROUP_ENABLED: u32 = 0x4;
pub const SE_GROUP_USE_FOR_DENY_ONLY: u32 = 0x10;
/// 프로세스 종료 코드: SCM이 띄우지 않음(1063). 인자 거부 2·파이프 실패 3과 다르다(C1)
pub const EXIT_NOT_SCM: i32 = 4;
pub const ERROR_SERVICE_SPECIFIC_ERROR: u32 = 1066;
pub const ERROR_CALL_NOT_IMPLEMENTED: u32 = 120;
const SERVICE_CONTROL_STOP: u32 = 1;
const SERVICE_CONTROL_INTERROGATE: u32 = 4;
const SERVICE_CONTROL_SHUTDOWN: u32 = 5;
/// SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN
pub const ACCEPTED_CONTROLS: u32 = 0x1 | 0x4;

/// 시작 거부 이유 — SCM의 서비스 고유 종료 코드(`sc query`로 보임)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refuse {
    Args,
    Account,
    Restricted,
    ServiceSid,
    Privilege,
    Harden,
    Pipe,
}

impl Refuse {
    pub fn code(self) -> u32 {
        match self {
            Refuse::Args => 11,
            Refuse::Account => 12,
            Refuse::Restricted => 13,
            Refuse::ServiceSid => 14,
            Refuse::Privilege => 15,
            Refuse::Harden => 16,
            Refuse::Pipe => 17,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    pub sid: String,
    pub attrs: u32,
}

/// 이 프로세스 토큰에서 읽은 사실(SID는 `ConvertSidToStringSidW`의 정규형 글자)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenFacts {
    pub user: String,
    pub groups: Vec<Group>,
    /// 켜짐·꺼짐 상관없이 토큰에 있는 특권 이름 — 꺼진 특권도 스스로 켤 수 있다(C4 ⓒ)
    pub privileges: Vec<String>,
    pub restricted: bool,
}

/// ServiceMain 인자: 서비스 이름 하나만(`sc start <서비스> <인자>`의 인자는 거부 — C5·B32)
pub fn check_args(argv: &[String]) -> Result<(), Refuse> {
    match argv {
        [name] if name.eq_ignore_ascii_case(SERVICE_NAME) => Ok(()),
        _ => Err(Refuse::Args),
    }
}

/// 등록이 기대대로인지 토큰으로 확인(D-B10 (가)). 글자는 정규형 그대로 비교한다
pub fn check_token(t: &TokenFacts) -> Result<(), Refuse> {
    if t.user != LOCAL_SERVICE {
        return Err(Refuse::Account);
    }
    if t.restricted {
        return Err(Refuse::Restricted);
    }
    let svc = t.groups.iter().any(|g| g.sid == SERVICE_SID && g.attrs & SE_GROUP_ENABLED != 0 && g.attrs & SE_GROUP_USE_FOR_DENY_ONLY == 0);
    if !svc {
        return Err(Refuse::ServiceSid);
    }
    if !t.privileges.iter().all(|p| ALLOWED_PRIVILEGES.contains(&p.as_str())) {
        return Err(Refuse::Privilege);
    }
    Ok(())
}

/// `S-1-5-80-` + 0으로 시작하지 않는 십진 u32 다섯 칸(서비스 SID 꼴)
pub fn is_service_sid(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("S-1-5-80-") else { return false };
    let parts: Vec<&str> = rest.split('-').collect();
    parts.len() == 5
        && parts.iter().all(|p| {
            !p.is_empty() && p.len() <= 10 && p.bytes().all(|b| b.is_ascii_digit()) && (p.len() == 1 || !p.starts_with('0')) && p.parse::<u32>().is_ok()
        })
}

/// 서비스로 뜬 파이프의 보안 설명자(C9·C10·B25): SYSTEM·서비스 SID만 전체, 대화형 사용자는 읽기(+속성 쓰기)만.
/// 토큰 사용자(LOCAL SERVICE — 이웃 서비스 수십 개가 같은 계정)에는 ACE가 없다. 개체 주인은 LOCAL SERVICE라
/// 주인의 숨은 DACL 다시 쓰기를 OWNER RIGHTS 읽기만으로 막는다(J2·J3). 무결성 Medium, 올려 보기 금지(M4)
pub fn service_pipe_sddl(sid: &str) -> Result<String, String> {
    if !is_service_sid(sid) {
        return Err("서비스 SID 꼴이 아닙니다".to_string());
    }
    Ok(format!("D:P(A;;FA;;;SY)(A;;FA;;;{sid})(A;;0x120189;;;IU)(A;;RC;;;OW)S:(ML;;NWNRNX;;;ME)"))
}

/// 수집기 프로세스·스레드·토큰 기본 DACL(C11): 이웃은 열 수 없고, 대화형 사용자는 조회 제한 정보만(앱의 진짜 서비스 확인 — NET-4 D7)
pub fn process_sddl(sid: &str) -> Result<String, String> {
    if !is_service_sid(sid) {
        return Err("서비스 SID 꼴이 아닙니다".to_string());
    }
    Ok(format!("D:P(A;;0x1fffff;;;SY)(A;;0x1fffff;;;{sid})(A;;0x1000;;;IU)(A;;RC;;;OW)"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Control {
    Stop,
    Interrogate,
    Ignore,
}

/// 제어 코드 → 할 일(C6). 사용자 정의 128~255·PAUSE 등은 모두 무시
pub fn control_action(code: u32) -> Control {
    match code {
        SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN => Control::Stop,
        SERVICE_CONTROL_INTERROGATE => Control::Interrogate,
        _ => Control::Ignore,
    }
}

/// 멈춤 요청 신호(처리기 스레드 → 서비스 스레드)
#[derive(Clone, Default)]
pub struct StopSignal(Arc<(Mutex<bool>, Condvar)>);

impl StopSignal {
    pub fn new() -> StopSignal {
        StopSignal::default()
    }
    pub fn request(&self) {
        let (m, cv) = &*self.0;
        *m.lock().unwrap_or_else(|e| e.into_inner()) = true;
        cv.notify_all();
    }
    pub fn is_requested(&self) -> bool {
        *self.0 .0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn wait(&self) {
        let (m, cv) = &*self.0;
        let mut g = m.lock().unwrap_or_else(|e| e.into_inner());
        while !*g {
            g = cv.wait(g).unwrap_or_else(|e| e.into_inner());
        }
    }
}

/// 제어 처리기 본문: 돌려주는 값은 SCM에 그대로 간다(0 = 받음, 120 = 받지 않음)
pub fn handle_control(code: u32, stop: &StopSignal) -> u32 {
    match control_action(code) {
        Control::Stop => {
            stop.request();
            0
        }
        Control::Interrogate => 0,
        Control::Ignore => ERROR_CALL_NOT_IMPLEMENTED,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Stopped = 1,
    StartPending = 2,
    StopPending = 3,
    Running = 4,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Status {
    pub state: State,
    pub accepted: u32,
    pub win32_exit: u32,
    pub specific: u32,
}

impl Status {
    fn of(state: State) -> Status {
        let accepted = if matches!(state, State::StartPending | State::Running) { ACCEPTED_CONTROLS } else { 0 };
        Status { state, accepted, win32_exit: 0, specific: 0 }
    }
    fn refused(r: Refuse) -> Status {
        Status { state: State::Stopped, accepted: 0, win32_exit: ERROR_SERVICE_SPECIFIC_ERROR, specific: r.code() }
    }
}

/// 돌고 있는 파이프 서버
pub trait Running {
    fn stop(self: Box<Self>);
}

/// 서비스가 부르는 바깥 일(실제는 `svc_win::WinEnv`, 시험은 가짜)
pub trait ServiceEnv {
    fn report(&mut self, s: Status);
    fn token(&mut self) -> Result<TokenFacts, String>;
    fn harden(&mut self) -> Result<(), String>;
    /// [NET-3e] 지난 세션 정리(확인 뒤·파이프 앞 — R15·C25). 멈춤 요청이 오면 남은 것은 두고 돌아온다. 실패해도 시작은 계속(앱 연결 때 다시 — R9)
    fn cleanup(&mut self, _stop: &StopSignal) {}
    fn serve(&mut self) -> Result<Box<dyn Running>, String>;
}

/// ServiceMain 본문. 돌아오면 STOPPED를 알린 뒤다
pub fn run(env: &mut dyn ServiceEnv, argv: &[String], stop: &StopSignal) {
    env.report(Status::of(State::StartPending));
    let checked = check_args(argv).and_then(|_| env.token().map_err(|_| Refuse::Account)).and_then(|t| check_token(&t)).and_then(|_| env.harden().map_err(|_| Refuse::Harden));
    if let Err(r) = checked {
        env.report(Status::refused(r));
        return;
    }
    env.cleanup(stop);
    if stop.is_requested() {
        env.report(Status::of(State::Stopped));
        return;
    }
    let server = match env.serve() {
        Ok(s) => s,
        Err(_) => {
            env.report(Status::refused(Refuse::Pipe));
            return;
        }
    };
    if !stop.is_requested() {
        env.report(Status::of(State::Running));
        stop.wait();
    }
    env.report(Status::of(State::StopPending));
    server.stop();
    env.report(Status::of(State::Stopped));
}
