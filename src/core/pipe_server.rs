//! [NET-3] 수집기 파이프 서버(Windows) — docs/ai/net3-cases.md M1~M5·M8·M9·M14·M15, net-cases N2·N4·N5·N8·N9·N10.
//! - 모든 인스턴스: 서버→클라이언트 한 방향(`PIPE_ACCESS_OUTBOUND` — 앱이 쓸 길이 없음, D-M2), 원격 거부(`PIPE_REJECT_REMOTE_CLIENTS` — M5),
//!   상속 안 되는 핸들(M15), 겹침 I/O(느린 클라이언트를 끊을 수 있게 — M8).
//! - 보안 설명자: SYSTEM·수집기 자신의 계정만 전체, 대화형 사용자(IU — 서비스 계정 빼고, D-B11)는 읽기(+속성 쓰기 — node·.NET 클라이언트가 연다)만 —
//!   인스턴스 추가(FILE_APPEND_DATA)·권한 바꾸기 없음(M3). 무결성 표지 Medium + 읽기·쓰기·실행 올려 보기 금지(Low 읽기도 거부 — M4).
//! - 첫 인스턴스만 `FILE_FLAG_FIRST_PIPE_INSTANCE`. 이름이 이미 있으면 내보내지 않고 `retry`마다 다시 시도(D-M3 (나)) —
//!   인스턴스 추가로 대체하지 않는다(공격자 SD를 물려받음 — G3).
//! - 연결을 받으면 **다음 인스턴스를 먼저 만든 뒤** 넘긴다: 이름이 풀리는 순간이 없다(M2).
//! - [NET-3b] 앱 신원(docs/ai/net3b-cases.md B1·B24, D-B9): 연결 토큰을 흉내 내어(식별 수준이면 충분) 토큰 사용자 SID를 읽고 바로 되돌린다.
//!   SQOS 없이 연 클라이언트(1368)·익명(1347)은 신원 모름 — 계정 줄을 받지 않는다. 앱 PID·세션 번호로 찾지 않는다(M6·B2).
//! - [NET-9] 받아들이기 고리는 자리를 기다리며 잠들지 않는다(docs/ai/net9-cases.md AF1~AF4·AF8·AF9): 상한이면 기다림 스레드
//!   (신원 있음은 계정마다 1·모두 `WAITERS` — D-W1, 신원 모름은 풀 전체에 1 — D-AF2 바꿈)가 같은 열쇠의 클라이언트만 깨워(D-AF4 (나)) 최대 500ms 기다리고,
//!   기다림 자리가 없으면 바로 판 줄 없이 끊는다.
use crate::core::collector::{Client, Hub};
use std::ffi::c_void;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, ERROR_IO_PENDING, ERROR_PIPE_CONNECTED, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows_sys::Win32::Security::{GetTokenInformation, RevertToSelf, TokenUser, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER};
use windows_sys::Win32::Storage::FileSystem::{WriteFile, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, PIPE_ACCESS_OUTBOUND};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, ImpersonateNamedPipeClient, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES,
    PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, GetCurrentProcess, GetCurrentThread, OpenProcessToken, OpenThreadToken, WaitForMultipleObjects, WaitForSingleObject,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

/// 서버 쪽 내보내기 버퍼(바이트)
const OUT_BUFFER: u32 = 64 * 1024;
/// 기다리는 일(연결·쓰기)을 멈춤·닫힘 확인 사이에 나누는 간격
const POLL_MS: u32 = 100;
/// 늘 연결을 기다리는 인스턴스 수
const LISTENERS: usize = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerState {
    /// 이름을 남이 쥐고 있어 내보내지 않음(다시 시도 중)
    Waiting,
    Serving,
    Stopped,
}

/// [NET-9] 신원 있는 연결이 상한일 때 떠난 자리를 기다리는 스레드: 계정마다 1개, 모두 이만큼(D-W1 — net9-cases AF4·AF8). 신원 모름은 따로 1개
const WAITERS: usize = 4;

/// 같은 열쇠의 다음 nudge까지 두는 간격 — 기다림 스레드가 거듭 생겨도 열쇠마다 이 간격에 한 번(AF9, O26 결함 f71cc55)
const NUDGE_GAP: Duration = Duration::from_millis(250);

struct Waiting {
    /// 기다림 스레드가 도는 열쇠(계정 SID, 신원 모름은 None) → 그 사이 들어와 바꿔 기다릴 가장 최근 연결
    accounts: HashMap<Option<String>, Option<Pipe>>,
    /// 열쇠마다 마지막으로 깨운 시각(기다림 스레드 수명과 상관없이 NUDGE_GAP을 지키려고)
    nudged: HashMap<Option<String>, Instant>,
    stats: AcceptStats,
}

struct Shared {
    stop: AtomicBool,
    state: Mutex<ServerState>,
    writers: Mutex<Vec<JoinHandle<()>>>,
    waiting: Mutex<Waiting>,
}

pub struct Server {
    shared: Arc<Shared>,
    hub: Hub,
    accept: Option<JoinHandle<()>>,
}

/// [NET-9] 받아들이기 숫자(시험·진단 — 결정적 지표, net9-cases D-AF5)
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AcceptStats {
    /// 받아들이기 고리가 자리를 기다리며 잠든 횟수(NET-9부터 고리는 잠들지 않아 늘 0 — 다시 잠들게 바꾸면 여기서 센다)
    pub loop_sleeps: u64,
    /// 상한·닫힘으로 판 줄 없이 끊은 연결 수(기다림 스레드가 끝내 끊은 것 포함)
    pub closed_full: u64,
    /// 시작한 기다림 스레드 수
    pub waiters_started: u64,
    /// 지금 도는 기다림 스레드 수
    pub waiters_now: usize,
    /// 기다림 스레드가 동시에 돈 최대 수
    pub waiters_max: usize,
}

impl Server {
    pub fn state(&self) -> ServerState {
        *self.shared.state.lock().unwrap()
    }

    pub fn stats(&self) -> AcceptStats {
        let w = self.shared.waiting.lock().unwrap();
        AcceptStats { waiters_now: w.accounts.len(), ..w.stats }
    }

    /// 멈춤: 모든 클라이언트를 닫고 인스턴스를 모두 닫는다(돌아오면 이름이 없다)
    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        self.shared.stop.store(true, Ordering::SeqCst);
        self.hub.close_all();
        if let Some(t) = self.accept.take() {
            let _ = t.join();
        }
        let ws: Vec<JoinHandle<()>> = std::mem::take(&mut *self.shared.writers.lock().unwrap());
        for w in ws {
            let _ = w.join();
        }
        *self.shared.state.lock().unwrap() = ServerState::Stopped;
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        if self.accept.is_some() {
            self.shutdown();
        }
    }
}

// 보안 설명자(LocalFree로 풀어야 함) — 스레드 사이로 넘기려고 감쌈
struct Sd(PSECURITY_DESCRIPTOR);
unsafe impl Send for Sd {}
impl Drop for Sd {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

struct Pipe(HANDLE);
unsafe impl Send for Pipe {}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn own_sid() -> Result<String, String> {
    unsafe {
        let mut t: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut t) == 0 {
            return Err(format!("프로세스 토큰 열기 실패 {}", GetLastError()));
        }
        let s = token_user(t);
        CloseHandle(t);
        s
    }
}

// 토큰의 사용자 SID 글자(토큰은 부르는 쪽이 닫는다)
fn token_user(t: HANDLE) -> Result<String, String> {
    unsafe {
        let mut buf = vec![0u8; 512];
        let mut n = 0u32;
        if GetTokenInformation(t, TokenUser, buf.as_mut_ptr() as *mut c_void, buf.len() as u32, &mut n) == 0 {
            return Err(format!("토큰 사용자 읽기 실패 {}", GetLastError()));
        }
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut p: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(tu.User.Sid, &mut p) == 0 {
            return Err("SID 글자 바꾸기 실패".to_string());
        }
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
        LocalFree(p as *mut c_void);
        Ok(s)
    }
}

/// 이 프로세스가 만들 파이프의 보안 설명자(SDDL). IU 0x120189 = FILE_GENERIC_READ | FILE_WRITE_ATTRIBUTES
pub fn pipe_sddl() -> Result<String, String> {
    let me = own_sid()?;
    Ok(format!("D:P(A;;FA;;;SY)(A;;FA;;;{me})(A;;0x120189;;;IU)S:(ML;;NWNRNX;;;ME)"))
}

// 연결한 앱의 계정 SID(신원을 못 얻으면 None). 흉내 내기는 이 스레드에서만, 끝나면 반드시 되돌린다 —
// 되돌리지 못하면 다음 인스턴스를 남의 신원으로 만들게 되므로 프로세스를 끝낸다(B24)
fn client_sid(p: &Pipe) -> Option<String> {
    unsafe {
        if ImpersonateNamedPipeClient(p.0) == 0 {
            return None;
        }
        let mut t: HANDLE = std::ptr::null_mut();
        let opened = OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, 1, &mut t) != 0;
        if RevertToSelf() == 0 {
            std::process::abort();
        }
        if !opened {
            return None;
        }
        let s = token_user(t).ok();
        CloseHandle(t);
        s
    }
}

fn security(sddl: &str) -> Result<Sd, String> {
    let w = wide(sddl);
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(), SDDL_REVISION_1, &mut sd, std::ptr::null_mut()) } == 0 {
        return Err(format!("보안 설명자 만들기 실패 {}", unsafe { GetLastError() }));
    }
    Ok(Sd(sd))
}

fn create(name: &[u16], sd: &Sd, first: bool) -> Result<Pipe, u32> {
    let sa = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: 0 };
    let open = PIPE_ACCESS_OUTBOUND | FILE_FLAG_OVERLAPPED | if first { FILE_FLAG_FIRST_PIPE_INSTANCE } else { 0 };
    let mode = PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS;
    let h = unsafe { CreateNamedPipeW(name.as_ptr(), open, mode, PIPE_UNLIMITED_INSTANCES, OUT_BUFFER, 0, 0, &sa) };
    if h == INVALID_HANDLE_VALUE {
        Err(unsafe { GetLastError() })
    } else {
        Ok(Pipe(h))
    }
}

fn close(p: Pipe) {
    unsafe {
        DisconnectNamedPipe(p.0);
        CloseHandle(p.0);
    }
}

struct Event(HANDLE);
impl Event {
    fn new() -> Event {
        Event(unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) })
    }
}
impl Drop for Event {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

// 겹침 일 하나를 끝날 때까지 기다린다. give_up()이 참이 되면 취소한다. Ok(전송 바이트) / Err(오류 — 취소 포함)
fn finish(h: HANDLE, ov: &OVERLAPPED, ev: &Event, give_up: &dyn Fn() -> bool) -> Result<u32, u32> {
    let mut n = 0u32;
    loop {
        if unsafe { WaitForSingleObject(ev.0, POLL_MS) } == 0 {
            break;
        }
        if give_up() {
            unsafe { CancelIoEx(h, ov) };
            break;
        }
    }
    if unsafe { GetOverlappedResult(h, ov, &mut n, 1) } != 0 {
        Ok(n)
    } else {
        Err(unsafe { GetLastError() })
    }
}

// 연결을 기다리는 인스턴스 하나(겹침 ConnectNamedPipe가 걸려 있음). OVERLAPPED는 걸린 동안 옮기면 안 되어 Box에 둔다
struct Listener {
    pipe: Pipe,
    ev: Event,
    ov: Box<OVERLAPPED>,
    // None = 기다리는 중, Some(true) = 연결됨, Some(false) = 그 인스턴스 오류
    done: Option<bool>,
}

fn listen(pipe: Pipe) -> Listener {
    let ev = Event::new();
    let mut ov = Box::new(OVERLAPPED { hEvent: ev.0, ..OVERLAPPED::default() });
    let done = if unsafe { ConnectNamedPipe(pipe.0, &mut *ov) } != 0 {
        Some(true)
    } else {
        match unsafe { GetLastError() } {
            ERROR_PIPE_CONNECTED => Some(true),
            ERROR_IO_PENDING => None,
            _ => Some(false),
        }
    };
    Listener { pipe, ev, ov, done }
}

impl Listener {
    // 기다림이 끝났는지 확인(기다리지 않음)
    fn poll(&mut self) -> Option<bool> {
        if self.done.is_none() && unsafe { WaitForSingleObject(self.ev.0, 0) } == 0 {
            let mut n = 0u32;
            self.done = Some(unsafe { GetOverlappedResult(self.pipe.0, &*self.ov, &mut n, 0) } != 0);
        }
        self.done
    }
    // 걸린 기다림을 거두고 닫는다
    fn cancel(self) {
        if self.done.is_none() {
            let mut n = 0u32;
            unsafe {
                CancelIoEx(self.pipe.0, &*self.ov);
                GetOverlappedResult(self.pipe.0, &*self.ov, &mut n, 1);
            }
        }
        close(self.pipe);
    }
    // 끝난 인스턴스를 꺼낸다(걸린 일 없음)
    fn into_pipe(self) -> Pipe {
        self.pipe
    }
}

// 다 쓰거나 실패할 때까지. 클라이언트가 닫히면(밀린 몫 상한·멈춤) 쓰던 것을 취소한다
fn write_all(p: &Pipe, data: &[u8], client: &Client) -> bool {
    let mut off = 0;
    while off < data.len() {
        let ev = Event::new();
        let mut ov = OVERLAPPED { hEvent: ev.0, ..OVERLAPPED::default() };
        let part = &data[off..];
        let ok = unsafe { WriteFile(p.0, part.as_ptr(), part.len() as u32, std::ptr::null_mut(), &mut ov) };
        if ok == 0 && unsafe { GetLastError() } != ERROR_IO_PENDING {
            return false;
        }
        match finish(p.0, &ov, &ev, &|| client.is_closed()) {
            Ok(n) if n > 0 => off += n as usize,
            _ => return false,
        }
    }
    true
}

fn writer(p: Pipe, client: Client) {
    while let Some(data) = client.next() {
        if !write_all(&p, &data, &client) {
            break;
        }
    }
    drop(client);
    // DisconnectNamedPipe는 클라이언트가 아직 읽지 않은 데이터를 버린다 — 이미 보낸 줄은 받게 핸들만 닫는다(O26 결함)
    unsafe { CloseHandle(p.0) };
}

/// `name`으로 파이프를 열어 `hub`의 클라이언트에 내보낸다. 돌아오기 전에 첫 인스턴스(되면 기다리는 인스턴스 둘 모두)를 만들어 본다.
/// 보안 설명자는 이 프로세스 계정 기준(`pipe_sddl` — 디버그·시험)
pub fn serve(name: &str, hub: Hub, retry: Duration) -> Result<Server, String> {
    serve_sddl(name, hub, retry, &pipe_sddl()?)
}

/// [NET-3c] `serve`와 같되 보안 설명자를 받는다(서비스 — `service::service_pipe_sddl`)
pub fn serve_sddl(name: &str, hub: Hub, retry: Duration, sddl: &str) -> Result<Server, String> {
    let sd = security(sddl)?;
    let wname = wide(name);
    let mut first = Vec::new();
    if let Ok(p) = create(&wname, &sd, true) {
        first.push(p);
        while first.len() < LISTENERS {
            match create(&wname, &sd, false) {
                Ok(p) => first.push(p),
                Err(_) => break,
            }
        }
    }
    let shared = Arc::new(Shared {
        stop: AtomicBool::new(false),
        state: Mutex::new(if !first.is_empty() { ServerState::Serving } else { ServerState::Waiting }),
        writers: Mutex::new(Vec::new()),
        waiting: Mutex::new(Waiting { accounts: HashMap::new(), nudged: HashMap::new(), stats: AcceptStats::default() }),
    });
    let (sh, hb) = (shared.clone(), hub.clone());
    let accept = std::thread::spawn(move || accept_loop(wname, sd, first, sh, hb, retry));
    Ok(Server { shared, hub, accept: Some(accept) })
}

fn keep_thread(sh: &Shared, t: JoinHandle<()>) {
    let mut ws = sh.writers.lock().unwrap();
    ws.retain(|w| !w.is_finished());
    ws.push(t);
}

// 판 줄 없이 끊음(상한·닫힘) — 센 뒤에 끊는다(클라이언트가 끊김을 보면 이미 셈)
fn refuse(sh: &Shared, pipe: Pipe) {
    sh.waiting.lock().unwrap().stats.closed_full += 1;
    close(pipe);
}

enum Claim {
    /// 새 기다림 스레드를 시작한다
    Start(Pipe),
    /// 그 열쇠의 기다림 스레드에 맡겼다(그 스레드가 이 연결로 바꿔 기다림) — 밀려난 앞 맡김이 있으면 끊을 것
    Deposited(Option<Pipe>),
    /// 기다림 자리가 없다 — 끊을 것
    Full(Pipe),
}

// [NET-9] 기다림 자리를 잡는다(열쇠: 계정 SID, 신원 모름은 None). 그 열쇠의 기다림 스레드가 이미 있으면 이 연결을 맡긴다(가장 최근 것만 —
// 앞 맡김은 밀려나 끊김). 신원 있음 기다림이 모두 WAITERS개면 못 잡음. 신원 모름 기다림은 풀 전체에 하나(WAITERS와 따로)
fn claim_waiter(sh: &Shared, who: &Option<String>, pipe: Pipe) -> Claim {
    let mut w = sh.waiting.lock().unwrap();
    if let Some(slot) = w.accounts.get_mut(who) {
        return Claim::Deposited(slot.replace(pipe));
    }
    if who.is_some() && w.accounts.keys().filter(|k| k.is_some()).count() >= WAITERS {
        return Claim::Full(pipe);
    }
    w.accounts.insert(who.clone(), None);
    w.stats.waiters_started += 1;
    w.stats.waiters_max = w.stats.waiters_max.max(w.accounts.len());
    Claim::Start(pipe)
}

// 같은 열쇠의 클라이언트만 깨운다 — 그 열쇠를 NUDGE_GAP 안에 이미 깨웠으면 건너뜀(어느 기다림 스레드가 깨웠든)
fn nudge_due(sh: &Shared, hub: &Hub, who: &Option<String>) {
    let due = {
        let mut w = sh.waiting.lock().unwrap();
        let now = Instant::now();
        if w.nudged.len() > 64 {
            w.nudged.retain(|_, t| now.duration_since(*t) < NUDGE_GAP);
        }
        match w.nudged.get(who) {
            Some(t) if now.duration_since(*t) < NUDGE_GAP => false,
            _ => {
                w.nudged.insert(who.clone(), now);
                true
            }
        }
    };
    if due {
        match who {
            Some(sid) => hub.nudge_account(sid),
            None => hub.nudge_unknown(),
        }
    }
}

// [NET-9] 받아들이기 고리 밖에서: 같은 열쇠의 클라이언트만 깨워(떠났으면 쓰기 오류로 자리가 빔 — 열쇠마다 NUDGE_GAP에 한 번) 연결마다 최대 500ms 자리를 기다린다.
// 그 사이 같은 열쇠의 새 연결이 맡겨지면 기다리던 연결은 끊고 새 연결로 처음부터 기다린다(폭주 끝의 정상 연결이 밀려 끊기지 않게).
// 붙으면 이 스레드가 그대로 쓰기 스레드가 된다. 멈춤·닫힘이면 바로 끝
fn wait_slot(sh: Arc<Shared>, hub: Hub, pipe: Pipe, who: Option<String>) {
    let attach = || match &who {
        Some(sid) => hub.attach_account(sid),
        None => hub.attach_unknown(),
    };
    let mut pipe = pipe;
    nudge_due(&sh, &hub, &who);
    let mut tries = 0;
    let mut got = None;
    while tries < 25 {
        if sh.stop.load(Ordering::SeqCst) || hub.is_shut() {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
        tries += 1;
        let newer = sh.waiting.lock().unwrap().accounts.get_mut(&who).and_then(Option::take);
        if let Some(p) = newer {
            refuse(&sh, std::mem::replace(&mut pipe, p));
            tries = 0;
        }
        // 앞 깨우기가 간격에 막혔으면 간격이 지나는 대로 깨운다
        nudge_due(&sh, &hub, &who);
        if let Some(c) = attach() {
            got = Some(c);
            break;
        }
    }
    let left = sh.waiting.lock().unwrap().accounts.remove(&who).flatten();
    if let Some(p) = left {
        refuse(&sh, p);
    }
    match got {
        Some(client) => writer(pipe, client),
        None => refuse(&sh, pipe),
    }
}

// 연결 하나를 넘긴다. 받아들이기 고리는 여기서 잠들지 않는다(D-AF2·D-W1): 자리가 없으면 기다림 스레드에 넘기거나
// (계정마다 1·모두 WAITERS, 신원 모름은 풀 전체에 1) 바로 판 줄 없이 끊는다
fn hand_off(sh: &Arc<Shared>, hub: &Hub, pipe: Pipe) {
    let who = client_sid(&pipe);
    let now = match &who {
        Some(sid) => hub.attach_account(sid),
        None => hub.attach_unknown(),
    };
    if let Some(client) = now {
        keep_thread(sh, std::thread::spawn(move || writer(pipe, client)));
        return;
    }
    if hub.is_shut() {
        return refuse(sh, pipe);
    }
    match claim_waiter(sh, &who, pipe) {
        Claim::Start(pipe) => {
            let (s, h) = (sh.clone(), hub.clone());
            keep_thread(sh, std::thread::spawn(move || wait_slot(s, h, pipe, who)));
        }
        Claim::Deposited(Some(old)) | Claim::Full(old) => refuse(sh, old),
        Claim::Deposited(None) => {}
    }
}

fn accept_loop(name: Vec<u16>, sd: Sd, mut first: Vec<Pipe>, sh: Arc<Shared>, hub: Hub, retry: Duration) {
    let stopped = || sh.stop.load(Ordering::SeqCst);
    // 첫 인스턴스: 남이 이름을 쥐었으면 놓을 때까지(인스턴스 추가로 대체하지 않음)
    if first.is_empty() {
        first.push(loop {
            if stopped() {
                return;
            }
            std::thread::sleep(retry);
            if let Ok(p) = create(&name, &sd, true) {
                *sh.state.lock().unwrap() = ServerState::Serving;
                break p;
            }
        });
    }
    // 기다리는 인스턴스를 늘 둘 둔다: 하나가 연결을 받아도 다른 하나가 기다리고 있어 바로 다시 여는 클라이언트도 바쁨을 받지 않는다.
    // 연결된 인스턴스를 넘기기 전에 새 인스턴스를 먼저 만든다 — 이름이 풀리는 순간이 없다(M2)
    let mut ls: Vec<Listener> = first.into_iter().map(listen).collect();
    loop {
        if stopped() {
            for l in ls {
                l.cancel();
            }
            return;
        }
        while ls.len() < LISTENERS {
            match create(&name, &sd, false) {
                Ok(p) => ls.push(listen(p)),
                Err(_) => break,
            }
        }
        let Some(i) = (0..ls.len()).find(|&i| ls[i].poll().is_some()) else {
            let evs: Vec<HANDLE> = ls.iter().map(|l| l.ev.0).collect();
            unsafe { WaitForMultipleObjects(evs.len() as u32, evs.as_ptr(), 0, POLL_MS) };
            continue;
        };
        if ls.len() == 1 {
            // 마지막 기다림을 넘기기 전에 대신할 인스턴스(이름을 쥔 채)
            match create(&name, &sd, false) {
                Ok(p) => ls.push(listen(p)),
                Err(_) => {
                    std::thread::sleep(Duration::from_millis(50));
                    continue;
                }
            }
        }
        let l = ls.swap_remove(i);
        let ok = l.done == Some(true);
        let pipe = l.into_pipe();
        if ok {
            hand_off(&sh, &hub, pipe);
        } else {
            // 연결 오류 — 판 줄 없이 끊음
            close(pipe);
        }
    }
}
