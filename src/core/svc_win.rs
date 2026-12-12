//! [NET-3c] 서비스 진입(Windows): SCM 디스패처·제어 처리기·토큰 사실 읽기·프로세스 보호. 판정과 차례는 `service`.
//! 사례 docs/ai/net3c-cases.md C1·C2·C5~C7·C9~C11·C22·C25·C26.
//! - SCM이 띄우지 않았으면 디스패처가 바로 1063을 돌려준다 → `EXIT_NOT_SCM`(콘솔로 대신 돌지 않는다 — C1·B28).
//! - 시스템이 부르는 함수(ServiceMain·처리기) 안의 패닉은 밖으로 풀리지 않게 잡고 프로세스를 끝낸다(C22·D-C8).
//! - [NET-3e] 확인 뒤·파이프 앞에 지난 세션 정리(Parameters 값의 이름만 — R15), 원천은 같은 기록을 씀.
//! - [NET-5b] 기록 저장소는 서비스 SD 확인(`svc_acl::SvcChecked` — SCM의 자기 서비스 SD, D-S4: 시작 정리와 세션마다)으로 감싼다.
//! - 계정 이름 찾기(LookupAccountSid — 도메인이면 바깥에 물음)를 쓰지 않는다. 특권 이름은 이 PC 안에서만(`LookupPrivilegeNameW`, 시스템 이름 없음 — C24)
use crate::core::collector::{Hub, HubLimits, RELEASE_PIPE};
use crate::core::etw::{EtwSource, EtwTracer};
use crate::core::reg_store::RegStore;
use crate::core::svc_acl::SvcChecked;
use crate::core::svc_query_win::WinScm;
use crate::core::trace_record::Record;
use crate::core::pipe_server::{self, Server};
use crate::core::service::{self, Group, Running, ServiceEnv, State, Status, StopSignal, TokenFacts, EXIT_NOT_SCM, SERVICE_NAME, SERVICE_SID};
use std::ffi::c_void;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HANDLE, LUID};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SetSecurityInfo, SDDL_REVISION_1, SE_KERNEL_OBJECT,
};
use windows_sys::Win32::Security::{
    GetSecurityDescriptorDacl, GetTokenInformation, IsTokenRestricted, LookupPrivilegeNameW, SetTokenInformation, TokenDefaultDacl, TokenGroups, TokenPrivileges, TokenUser,
    ACL, DACL_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, TOKEN_ADJUST_DEFAULT, TOKEN_DEFAULT_DACL, TOKEN_GROUPS,
    TOKEN_INFORMATION_CLASS, TOKEN_PRIVILEGES, TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::System::Services::{
    RegisterServiceCtrlHandlerExW, SetServiceStatus, StartServiceCtrlDispatcherW, SERVICE_STATUS, SERVICE_STATUS_HANDLE, SERVICE_TABLE_ENTRYW,
    SERVICE_WIN32_OWN_PROCESS,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetCurrentThread, OpenProcessToken};

const ERROR_FAILED_SERVICE_CONTROLLER_CONNECT: u32 = 1063;
/// 디스패처가 1063 밖의 이유로 실패
const EXIT_DISPATCHER_FAILED: i32 = 5;
/// 인자 하나의 상한(UTF-16 단위) — 넘으면 잘라 읽는다(어차피 인자는 거부된다)
const MAX_ARG: usize = 4096;
/// 읽는 인자 수 상한
const MAX_ARGS: usize = 64;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

static STOP: OnceLock<StopSignal> = OnceLock::new();

fn stop_signal() -> &'static StopSignal {
    STOP.get_or_init(StopSignal::new)
}

/// 릴리스 수집기의 진입: SCM 디스패처에 붙는다. SCM 밖이면 바로 `EXIT_NOT_SCM`
pub fn run_dispatcher() -> i32 {
    let mut name = wide(SERVICE_NAME);
    let table = [SERVICE_TABLE_ENTRYW { lpServiceName: name.as_mut_ptr(), lpServiceProc: Some(service_main) }, SERVICE_TABLE_ENTRYW::default()];
    if unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) } != 0 {
        return 0;
    }
    if unsafe { GetLastError() } == ERROR_FAILED_SERVICE_CONTROLLER_CONNECT {
        EXIT_NOT_SCM
    } else {
        EXIT_DISPATCHER_FAILED
    }
}

// 시스템이 부르는 함수 안의 패닉: 밖으로 풀리면 정의되지 않은 동작 — 잡아서 프로세스를 끝낸다
fn no_unwind<T>(f: impl FnOnce() -> T) -> T {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(v) => v,
        Err(_) => std::process::abort(),
    }
}

unsafe extern "system" fn service_main(argc: u32, argv: *mut *mut u16) {
    no_unwind(|| {
        let args = unsafe { read_args(argc, argv) };
        let name = wide(SERVICE_NAME);
        let h = unsafe { RegisterServiceCtrlHandlerExW(name.as_ptr(), Some(handler), std::ptr::null()) };
        if h.is_null() {
            return;
        }
        let mut env = WinEnv { handle: h, checkpoint: 0, record: None };
        service::run(&mut env, &args, stop_signal());
    })
}

unsafe extern "system" fn handler(code: u32, _ev: u32, _data: *mut c_void, _ctx: *mut c_void) -> u32 {
    no_unwind(|| service::handle_control(code, stop_signal()))
}

// SCM이 준 인자(바깥 입력): 수·길이를 자르고 글자로. 판정은 service::check_args
unsafe fn read_args(argc: u32, argv: *mut *mut u16) -> Vec<String> {
    let mut out = Vec::new();
    if argv.is_null() {
        return out;
    }
    for i in 0..(argc as usize).min(MAX_ARGS + 1) {
        let p = unsafe { *argv.add(i) };
        if p.is_null() {
            out.push(String::new());
            continue;
        }
        let mut len = 0;
        while len < MAX_ARG && unsafe { *p.add(len) } != 0 {
            len += 1;
        }
        out.push(String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) }));
    }
    out
}

struct WinEnv {
    handle: SERVICE_STATUS_HANDLE,
    checkpoint: u32,
    /// [NET-3e] 지난 세션 이름 기록(Parameters 값) — cleanup에서 만들어 serve의 원천에 넘김
    record: Option<Arc<Mutex<Record>>>,
}

struct PipeRunning(Server);
impl Running for PipeRunning {
    fn stop(self: Box<Self>) {
        self.0.stop();
    }
}

impl ServiceEnv for WinEnv {
    fn report(&mut self, s: Status) {
        let pending = matches!(s.state, State::StartPending | State::StopPending);
        self.checkpoint = if pending { self.checkpoint + 1 } else { 0 };
        let st = SERVICE_STATUS {
            dwServiceType: SERVICE_WIN32_OWN_PROCESS,
            dwCurrentState: s.state as u32,
            dwControlsAccepted: s.accepted,
            dwWin32ExitCode: s.win32_exit,
            dwServiceSpecificExitCode: s.specific,
            dwCheckPoint: self.checkpoint,
            dwWaitHint: if pending { 3000 } else { 0 },
        };
        unsafe { SetServiceStatus(self.handle, &st) };
    }
    fn token(&mut self) -> Result<TokenFacts, String> {
        own_token_facts()
    }
    fn harden(&mut self) -> Result<(), String> {
        harden(&service::process_sddl(SERVICE_SID)?)
    }
    fn cleanup(&mut self, stop: &StopSignal) {
        // 읽지 못하면 정리 없이 계속 — 원천이 앱 연결 때 다시 읽고, 그때도 못 읽으면 세션을 만들지 않는다(R9·D-C5)
        let mut r = Record::new(Box::new(SvcChecked::new(Box::new(WinScm), Box::new(RegStore::service()))), false);
        if r.load().is_ok() {
            r.cleanup(&mut EtwTracer, &|| stop.is_requested());
        }
        self.record = Some(Arc::new(Mutex::new(r)));
    }
    fn serve(&mut self) -> Result<Box<dyn Running>, String> {
        let sddl = service::service_pipe_sddl(SERVICE_SID)?;
        let record = self.record.take().unwrap_or_else(|| Arc::new(Mutex::new(Record::new(Box::new(SvcChecked::new(Box::new(WinScm), Box::new(RegStore::service()))), false))));
        let hub = Hub::new(Box::new(EtwSource::with_record(record)), HubLimits::default());
        let server = pipe_server::serve_sddl(RELEASE_PIPE, hub, Duration::from_secs(1), &sddl)?;
        Ok(Box::new(PipeRunning(server)))
    }
}

struct Token(HANDLE);
impl Drop for Token {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

fn open_own_token(access: u32) -> Result<Token, String> {
    let mut t: HANDLE = std::ptr::null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), access, &mut t) } == 0 {
        return Err(format!("프로세스 토큰 열기 실패 {}", unsafe { GetLastError() }));
    }
    Ok(Token(t))
}

// 토큰 정보를 크기만큼 읽는다(8바이트 맞춤)
fn token_info(t: &Token, class: TOKEN_INFORMATION_CLASS) -> Result<Vec<u64>, String> {
    let mut n = 0u32;
    unsafe { GetTokenInformation(t.0, class, std::ptr::null_mut(), 0, &mut n) };
    if n == 0 || n > 1 << 20 {
        return Err(format!("토큰 정보 크기 {n}"));
    }
    let mut buf = vec![0u64; (n as usize).div_ceil(8)];
    if unsafe { GetTokenInformation(t.0, class, buf.as_mut_ptr() as *mut c_void, n, &mut n) } == 0 {
        return Err(format!("토큰 정보 읽기 실패 {}", unsafe { GetLastError() }));
    }
    Ok(buf)
}

fn sid_text(sid: PSID) -> Result<String, String> {
    let mut p: *mut u16 = std::ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(sid, &mut p) } == 0 {
        return Err("SID 글자 바꾸기 실패".to_string());
    }
    let mut len = 0;
    while unsafe { *p.add(len) } != 0 {
        len += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) });
    unsafe { LocalFree(p as *mut c_void) };
    Ok(s)
}

fn privilege_name(luid: &LUID) -> Result<String, String> {
    let mut buf = [0u16; 128];
    let mut n = buf.len() as u32;
    if unsafe { LookupPrivilegeNameW(std::ptr::null(), luid, buf.as_mut_ptr(), &mut n) } == 0 {
        return Err(format!("특권 이름 찾기 실패 {}", unsafe { GetLastError() }));
    }
    Ok(String::from_utf16_lossy(&buf[..(n as usize).min(buf.len())]))
}

/// 이 프로세스 토큰의 사실(사용자·그룹과 속성·특권 이름·제한 여부)
pub fn own_token_facts() -> Result<TokenFacts, String> {
    let t = open_own_token(TOKEN_QUERY)?;
    let user = {
        let b = token_info(&t, TokenUser)?;
        let tu = unsafe { &*(b.as_ptr() as *const TOKEN_USER) };
        sid_text(tu.User.Sid)?
    };
    let groups = {
        let b = token_info(&t, TokenGroups)?;
        let tg = b.as_ptr() as *const TOKEN_GROUPS;
        let n = unsafe { (*tg).GroupCount } as usize;
        let first = unsafe { std::ptr::addr_of!((*tg).Groups) } as *const windows_sys::Win32::Security::SID_AND_ATTRIBUTES;
        let mut v = Vec::with_capacity(n);
        for i in 0..n {
            let g = unsafe { &*first.add(i) };
            v.push(Group { sid: sid_text(g.Sid)?, attrs: g.Attributes });
        }
        v
    };
    let privileges = {
        let b = token_info(&t, TokenPrivileges)?;
        let tp = b.as_ptr() as *const TOKEN_PRIVILEGES;
        let n = unsafe { (*tp).PrivilegeCount } as usize;
        let first = unsafe { std::ptr::addr_of!((*tp).Privileges) } as *const windows_sys::Win32::Security::LUID_AND_ATTRIBUTES;
        let mut v = Vec::with_capacity(n);
        for i in 0..n {
            let la = unsafe { &*first.add(i) };
            v.push(privilege_name(&la.Luid)?);
        }
        v
    };
    let restricted = unsafe { IsTokenRestricted(t.0) } != 0;
    Ok(TokenFacts { user, groups, privileges, restricted })
}

struct Sd(PSECURITY_DESCRIPTOR);
impl Drop for Sd {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

// 프로세스·현재 스레드 DACL과 토큰 기본 DACL(뒤에 만드는 스레드·개체)을 `sddl`로(C11)
fn harden(sddl: &str) -> Result<(), String> {
    let w = wide(sddl);
    let mut raw: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(), SDDL_REVISION_1, &mut raw, std::ptr::null_mut()) } == 0 {
        return Err(format!("보안 설명자 만들기 실패 {}", unsafe { GetLastError() }));
    }
    let sd = Sd(raw);
    let (mut present, mut defaulted) = (0, 0);
    let mut dacl: *mut ACL = std::ptr::null_mut();
    if unsafe { GetSecurityDescriptorDacl(sd.0, &mut present, &mut dacl, &mut defaulted) } == 0 || present == 0 || dacl.is_null() {
        return Err("DACL 꺼내기 실패".to_string());
    }
    let info = DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION;
    for (what, h) in [("프로세스", unsafe { GetCurrentProcess() }), ("스레드", unsafe { GetCurrentThread() })] {
        let r = unsafe { SetSecurityInfo(h, SE_KERNEL_OBJECT, info, std::ptr::null_mut(), std::ptr::null_mut(), dacl, std::ptr::null()) };
        if r != 0 {
            return Err(format!("{what} DACL 설정 실패 {r}"));
        }
    }
    let t = open_own_token(TOKEN_ADJUST_DEFAULT)?;
    let dd = TOKEN_DEFAULT_DACL { DefaultDacl: dacl };
    if unsafe { SetTokenInformation(t.0, TokenDefaultDacl, &dd as *const _ as *const c_void, std::mem::size_of::<TOKEN_DEFAULT_DACL>() as u32) } == 0 {
        return Err(format!("토큰 기본 DACL 설정 실패 {}", unsafe { GetLastError() }));
    }
    drop(sd);
    Ok(())
}
