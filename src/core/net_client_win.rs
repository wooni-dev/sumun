//! [NET-4] 앱 쪽 수집기 클라이언트(Windows): 파이프 열기·OS 사실·실행 스레드. 판정과 줄 해석은 `net_client`.
//! 사례 docs/ai/net4-cases.md A1~A9·A13·A15·A16·A21·A22. 결정 D-A1~D-A3·D-A6·D-A8.
//! - 열기: 읽기만(`FILE_GENERIC_READ`) + SQOS 식별 — 가짜 서버는 앱 사용자로 행동할 수 없고(A7), 수집기는 앱 계정을 확인해 계정 줄을 보낸다(A8).
//!   앱은 파이프에 쓰지 않는다. 231(바쁨)이면 짧게 기다려 몇 번만 다시 연다(A15).
//! - 판정은 **연 그 핸들로**, 사실은 연 뒤에 묻고(A4), 통과하기 전에는 한 바이트도 읽지 않는다(A9). 거부한 핸들은 바로 닫는다(A16).
//! - 같은 파일: 서버 프로세스 실행 파일과 기대 파일을 열어 볼륨 번호·파일 번호로 비교한다(경로 글자 비교가 아님 — D-A3).
//! - 실행 스레드: 1초 간격으로 다시 붙고, 5초 동안 아무 바이트도 없으면 끊는다(A13). 서비스를 켜거나 권한을 올리는 일은 하지 않는다(A17).
//! - [NET-4b] 판정을 통과했는데 판 줄 전에 닫히면 "수집기 바쁨"(자리 없음 — D-B6·B24). 한 바퀴를 패닉 격리로 감싸
//!   Sink 등에서 패닉이 나면 "수집기 확인 실패"로 두고 1초 뒤 다시 붙는다(D-B7·B16).
use crate::core::guard;
use crate::core::net_client::{closed_state, judge, classify, Facts, LineReader, NetState, Service, Session, Step, Target, RETRY, STALL};
use crate::core::netconn::RawEvent;
use crate::core::service::SERVICE_NAME;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, GetSecurityInfo, SE_KERNEL_OBJECT};
use windows_sys::Win32::Security::{OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, GetFileInformationByHandle, ReadFile, BY_HANDLE_FILE_INFORMATION, FILE_GENERIC_READ, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING, SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT,
};
use windows_sys::Win32::System::Pipes::{GetNamedPipeServerProcessId, PeekNamedPipe, WaitNamedPipeW};
use windows_sys::Win32::System::Services::{
    CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatusEx, SC_MANAGER_CONNECT, SC_STATUS_PROCESS_INFO, SERVICE_QUERY_STATUS, SERVICE_RUNNING,
    SERVICE_STATUS_PROCESS, SERVICE_STOPPED,
};
use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

const ERROR_PIPE_BUSY: u32 = 231;
const ERROR_SERVICE_DOES_NOT_EXIST: u32 = 1060;
/// 231이면 다시 여는 횟수와 한 번 기다리는 시간(창을 막지 않게 짧게 — A15)
const BUSY_TRIES: usize = 3;
const BUSY_WAIT_MS: u32 = 300;
/// 한 번에 읽는 바이트
const READ_CHUNK: u32 = 64 * 1024;
const POLL: Duration = Duration::from_millis(50);

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn wide_path(p: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    p.as_os_str().encode_wide().chain(Some(0)).collect()
}

/// 연 파이프(클라이언트 끝). 닫히면 핸들도 닫힌다
pub struct PipeHandle(usize);

impl PipeHandle {
    fn h(&self) -> HANDLE {
        self.0 as HANDLE
    }
}

impl Drop for PipeHandle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.h()) };
    }
}

/// 수집기 파이프를 읽기만·SQOS 식별로 연다(A7·D-A8)
pub fn open_pipe(name: &str) -> Result<PipeHandle, u32> {
    let w = wide(name);
    for i in 0..BUSY_TRIES {
        let h = unsafe {
            CreateFileW(w.as_ptr(), FILE_GENERIC_READ, 0, std::ptr::null(), OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, std::ptr::null_mut())
        };
        if h != INVALID_HANDLE_VALUE {
            return Ok(PipeHandle(h as usize));
        }
        let e = unsafe { GetLastError() };
        if e != ERROR_PIPE_BUSY || i + 1 == BUSY_TRIES {
            return Err(e);
        }
        unsafe { WaitNamedPipeW(w.as_ptr(), BUSY_WAIT_MS) };
    }
    Err(ERROR_PIPE_BUSY)
}

/// 수집기 서비스 상태(서비스 관리자에 읽기만 — 켜지 않는다)
pub fn service_state() -> Service {
    service_state_of(SERVICE_NAME)
}

pub fn service_state_of(name: &str) -> Service {
    let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
    if scm.is_null() {
        return Service::Unknown(unsafe { GetLastError() });
    }
    let w = wide(name);
    let svc = unsafe { OpenServiceW(scm, w.as_ptr(), SERVICE_QUERY_STATUS) };
    if svc.is_null() {
        let e = unsafe { GetLastError() };
        unsafe { CloseServiceHandle(scm) };
        return if e == ERROR_SERVICE_DOES_NOT_EXIST { Service::NotInstalled } else { Service::Unknown(e) };
    }
    let mut st: SERVICE_STATUS_PROCESS = unsafe { std::mem::zeroed() };
    let mut need = 0u32;
    let ok = unsafe {
        QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, &mut st as *mut _ as *mut u8, std::mem::size_of::<SERVICE_STATUS_PROCESS>() as u32, &mut need)
    } != 0;
    let e = unsafe { GetLastError() };
    unsafe {
        CloseServiceHandle(svc);
        CloseServiceHandle(scm);
    }
    if !ok {
        return Service::Unknown(e);
    }
    match st.dwCurrentState {
        SERVICE_RUNNING => Service::Running(st.dwProcessId),
        SERVICE_STOPPED => Service::Stopped,
        _ => Service::Pending,
    }
}

/// 이 인스턴스를 만든 프로세스의 PID(K1 — 지금 쥔 프로세스가 아닐 수 있어 주인 확인과 함께 쓴다)
pub fn server_pid(p: &PipeHandle) -> Result<u32, u32> {
    let mut pid = 0u32;
    if unsafe { GetNamedPipeServerProcessId(p.h(), &mut pid) } == 0 {
        return Err(unsafe { GetLastError() });
    }
    Ok(pid)
}

/// 연 파이프의 보안 설명자 주인(SID 글자) — 일반 사용자는 LS·서비스 SID로 위조할 수 없다(K2·D-A1)
pub fn pipe_owner(p: &PipeHandle) -> Result<String, u32> {
    let mut owner: PSID = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let r = unsafe {
        GetSecurityInfo(p.h(), SE_KERNEL_OBJECT, OWNER_SECURITY_INFORMATION, &mut owner, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), &mut sd)
    };
    if r != 0 {
        return Err(r);
    }
    let out = sid_text(owner);
    unsafe { LocalFree(sd) };
    out
}

fn sid_text(sid: PSID) -> Result<String, u32> {
    if sid.is_null() {
        return Err(1);
    }
    let mut p: *mut u16 = std::ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(sid, &mut p) } == 0 {
        return Err(unsafe { GetLastError() });
    }
    let mut n = 0;
    while n < 256 && unsafe { *p.add(n) } != 0 {
        n += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, n) });
    unsafe { LocalFree(p as *mut c_void) };
    Ok(s)
}

// 파일의 (볼륨 번호, 파일 번호)
fn file_id(path: &Path) -> Result<(u32, u64), u32> {
    let w = wide_path(path);
    let h = unsafe {
        CreateFileW(w.as_ptr(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, std::ptr::null(), OPEN_EXISTING, 0, std::ptr::null_mut())
    };
    if h == INVALID_HANDLE_VALUE {
        return Err(unsafe { GetLastError() });
    }
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetFileInformationByHandle(h, &mut info) } != 0;
    let e = unsafe { GetLastError() };
    unsafe { CloseHandle(h) };
    if !ok {
        return Err(e);
    }
    Ok((info.dwVolumeSerialNumber, ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64))
}

/// 프로세스 `pid`의 실행 파일이 `expected`와 같은 파일인가(D-A3). 끝난 PID·읽기 거부는 Err
pub fn same_file_as(pid: u32, expected: &Path) -> Result<bool, u32> {
    if pid == 0 {
        return Err(87);
    }
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return Err(unsafe { GetLastError() });
    }
    let mut buf = vec![0u16; 32768];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) } != 0;
    let e = unsafe { GetLastError() };
    unsafe { CloseHandle(h) };
    if !ok {
        return Err(e);
    }
    let image = PathBuf::from(String::from_utf16_lossy(&buf[..(len as usize).min(buf.len())]));
    Ok(file_id(&image)? == file_id(expected)?)
}

/// 앱 옆 `sumun-collector.exe`(D-A2 — 디버그·릴리스 같은 규칙)
pub fn expected_collector() -> Option<PathBuf> {
    Some(std::env::current_exe().ok()?.parent()?.join("sumun-collector.exe"))
}

/// 판정에 쓰는 OS 사실(실제는 `WinOs`, 시험은 가짜)
pub trait Os: Send {
    fn service(&mut self) -> Service;
    fn facts(&mut self, pipe: &PipeHandle, expected: &Path) -> Facts;
}

pub struct WinOs;

impl Os for WinOs {
    fn service(&mut self) -> Service {
        service_state()
    }
    fn facts(&mut self, pipe: &PipeHandle, expected: &Path) -> Facts {
        let server_pid = server_pid(pipe);
        let service = service_state();
        let owner = pipe_owner(pipe);
        let same_file = match server_pid {
            Ok(p) => same_file_as(p, expected),
            Err(e) => Err(e),
        };
        Facts { service, server_pid, owner, same_file }
    }
}

/// 받은 것을 넘길 곳(앱 쪽 — NET-4b)
pub trait Sink: Send + 'static {
    fn state(&self, s: NetState);
    fn event(&self, e: RawEvent);
    fn status(&self, lost: u64, unowned: u64);
    /// 지금까지 버린 줄 수(늘어날 때만)
    fn dropped(&self, n: u64);
    /// [NET-12] 목록 이름 줄 — 기본 구현은 아무것도 안 함(NetLink가 덮어씀)
    fn proc_name(&self, _pid: u32, _name: String) {}
}

pub enum Outcome {
    Accepted(PipeHandle),
    State(NetState),
}

/// 한 번 열어 그 핸들로 판정한다. 통과하면 핸들을 돌려주고, 아니면 닫고 상태를 돌려준다
pub fn connect_once(target: &Target, expected: &Path, os: &mut dyn Os) -> Outcome {
    let Some(name) = target.pipe() else { return Outcome::State(NetState::VerifyFailed) };
    match open_pipe(name) {
        Err(e) => Outcome::State(closed_state(target, os.service(), e)),
        Ok(h) => {
            let f = os.facts(&h, expected);
            if judge(target, &f) {
                Outcome::Accepted(h)
            } else {
                drop(h);
                Outcome::State(NetState::VerifyFailed)
            }
        }
    }
}

pub struct ClientHandle {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl ClientHandle {
    /// 멈추라고 알리고 스레드가 끝날 때까지 기다린다(약 1초 안)
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

struct Run {
    sink: Box<dyn Sink>,
    last: Option<NetState>,
    dropped: u64,
    reported: u64,
}

impl Run {
    fn set(&mut self, s: NetState) {
        if self.last != Some(s) {
            self.last = Some(s);
            self.sink.state(s);
        }
    }
    fn add_dropped(&mut self, n: u64) {
        self.dropped += n;
        if self.dropped != self.reported {
            self.reported = self.dropped;
            self.sink.dropped(self.dropped);
        }
    }
}

fn wait(stop: &AtomicBool, d: Duration) {
    let end = Instant::now() + d;
    while Instant::now() < end && !stop.load(Ordering::SeqCst) {
        thread::sleep(POLL);
    }
}

// 판정을 통과한 연결을 읽는다. 끊김·멈춤·판 다름이면 돌아온다
fn read_loop(h: &PipeHandle, run: &mut Run, stop: &AtomicBool) {
    let mut reader = LineReader::new();
    let mut session = Session::new();
    let mut seen = 0u64;
    let mut last_byte = Instant::now();
    let mut buf = vec![0u8; READ_CHUNK as usize];
    // 판 줄을 받았는가 — 받기 전에 닫히면 자리 없음(D-B6)
    let mut hello = false;
    let closed = |hello: bool| if hello { NetState::NoCollector } else { NetState::Busy };
    while !stop.load(Ordering::SeqCst) {
        let mut avail = 0u32;
        if unsafe { PeekNamedPipe(h.h(), std::ptr::null_mut(), 0, std::ptr::null_mut(), &mut avail, std::ptr::null_mut()) } == 0 {
            run.set(closed(hello));
            return;
        }
        if avail == 0 {
            if last_byte.elapsed() > STALL {
                run.set(NetState::NoCollector);
                return;
            }
            thread::sleep(POLL);
            continue;
        }
        let mut n = 0u32;
        if unsafe { ReadFile(h.h(), buf.as_mut_ptr(), avail.min(READ_CHUNK), &mut n, std::ptr::null_mut()) } == 0 {
            run.set(closed(hello));
            return;
        }
        last_byte = Instant::now();
        let lines = reader.push(&buf[..n as usize]);
        let mut drops = reader.dropped() - seen;
        seen = reader.dropped();
        for line in lines {
            match session.take(classify(&line)) {
                Step::Hello => {
                    hello = true;
                    run.set(NetState::Connected)
                }
                Step::Ignore => {}
                Step::Event(e) => run.sink.event(e),
                Step::Status { lost, unowned } => run.sink.status(lost, unowned),
                Step::StartFailed(_) => run.set(NetState::StartFailed),
                Step::ProcName { pid, name } => run.sink.proc_name(pid, name),
                Step::Drop => drops += 1,
                Step::Mismatch => {
                    run.add_dropped(drops);
                    run.set(NetState::VersionMismatch);
                    return;
                }
            }
        }
        run.add_dropped(drops);
    }
}

/// 실행 스레드를 띄운다: 붙기 → 판정 → 읽기 → 끊기면 1초 뒤 다시
pub fn spawn(target: Target, expected: PathBuf, mut os: Box<dyn Os>, sink: Box<dyn Sink>) -> ClientHandle {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let thread = thread::spawn(move || {
        let mut run = Run { sink, last: None, dropped: 0, reported: 0 };
        while !flag.load(Ordering::SeqCst) {
            let turn = guard::isolate(|| match connect_once(&target, &expected, os.as_mut()) {
                Outcome::State(s) => run.set(s),
                Outcome::Accepted(h) => {
                    read_loop(&h, &mut run, &flag);
                    drop(h);
                }
            });
            if turn.is_err() {
                run.set(NetState::VerifyFailed);
            }
            wait(&flag, RETRY);
        }
    });
    ClientHandle { stop, thread: Some(thread) }
}
