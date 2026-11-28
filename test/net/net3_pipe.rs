// [NET-3] 수집기 파이프 서버(실제 이름 있는 파이프 — 일반 권한)
// 사례: docs/ai/net3-cases.md M1·M2·M3·M4·M5·M8·M9·M11·M12·M14·M15, net-cases N2·N4·N5·N8·N9·N10·N39.
// Low 무결성은 내 토큰을 복사해 무결성만 Low로 바꾼 흉내 스레드에서 연다(net3-cases 실험 5, 결정 D-M6 (가)).
// 시간 단언은 넉넉한 상한(심장 박동 200ms의 10배 이상)만 둔다(O43).
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};
use sumun::core::pipe_server::{serve, Server, ServerState};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSidToSidW, GetSecurityInfo, SE_FILE_OBJECT};
use windows_sys::Win32::Security::{
    DuplicateTokenEx, GetAce, GetLengthSid, GetTokenInformation, RevertToSelf, SetTokenInformation, SecurityImpersonation, TokenImpersonation,
    TokenIntegrityLevel, TokenUser, ACCESS_ALLOWED_ACE, ACL, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SID_AND_ATTRIBUTES,
    TOKEN_ALL_ACCESS, TOKEN_MANDATORY_LABEL, TOKEN_USER,
};
use windows_sys::Win32::Storage::FileSystem::{CreateFileW, ReadFile, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, OPEN_EXISTING, PIPE_ACCESS_OUTBOUND};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows_sys::Win32::System::Pipes::{CreateNamedPipeW, WaitNamedPipeW, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT};
use windows_sys::Win32::System::Threading::{CreateEventW, GetCurrentProcess, OpenProcessToken, SetThreadToken, WaitForSingleObject};

const ACCESS_DENIED: u32 = 5;
const FILE_NOT_FOUND: u32 = 2;
const PIPE_BUSY: u32 = 231;

static SEQ: AtomicU32 = AtomicU32::new(0);
fn pipe_name(tag: &str) -> String {
    format!(r"\\.\pipe\sumun-net3-test-{}-{}-{tag}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst))
}
fn short(name: &str) -> &str {
    name.trim_start_matches(r"\\.\pipe\")
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

// ---------- 시험 원천 ----------
#[derive(Default)]
struct Log {
    starts: u32,
    stops: u32,
    running: bool,
    overlap: u32,
    publishers: Vec<Publisher>,
}
struct TestSource(Arc<Mutex<Log>>);
impl Source for TestSource {
    fn start(&mut self, out: Publisher) {
        let mut l = self.0.lock().unwrap();
        if l.running {
            l.overlap += 1;
        }
        l.running = true;
        l.starts += 1;
        l.publishers.push(out);
    }
    fn stop(&mut self) {
        let mut l = self.0.lock().unwrap();
        l.running = false;
        l.stops += 1;
    }
}

struct Rig {
    hub: Hub,
    log: Arc<Mutex<Log>>,
    server: Option<Server>,
}
fn rig(name: &str, limits: HubLimits) -> Rig {
    let log = Arc::new(Mutex::new(Log::default()));
    let hub = Hub::new(Box::new(TestSource(log.clone())), limits);
    let s = serve(name, hub.clone(), Duration::from_millis(200));
    assert!(s.is_ok(), "서버 시작: {:?}", s.as_ref().err());
    Rig { hub, log, server: s.ok() }
}
fn limits() -> HubLimits {
    HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() }
}
impl Rig {
    fn publisher(&self) -> Publisher {
        let t = Instant::now();
        loop {
            if let Some(p) = self.log.lock().unwrap().publishers.last().cloned() {
                return p;
            }
            assert!(t.elapsed() < Duration::from_secs(3), "원천 시작(Publisher)");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    fn state(&self) -> ServerState {
        self.server.as_ref().map(|s| s.state()).unwrap_or(ServerState::Stopped)
    }
    fn stop(&mut self) {
        if let Some(s) = self.server.take() {
            s.stop();
        }
    }
}
impl Drop for Rig {
    fn drop(&mut self) {
        self.stop();
    }
}

fn wait_until(ms: u64, what: &str, mut f: impl FnMut() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_millis(ms), "{what} ({ms}ms 안)");
        std::thread::sleep(Duration::from_millis(20));
    }
}

// ---------- 클라이언트(겹침 I/O로 시간 제한 읽기) ----------
enum Read {
    Line(String),
    Timeout,
    Closed,
}
struct Conn {
    h: HANDLE,
    buf: Vec<u8>,
    raw: Vec<u8>,
}
fn open(name: &str, access: u32) -> Result<Conn, u32> {
    let w = wide(name);
    let h = unsafe { CreateFileW(w.as_ptr(), access, 0, std::ptr::null(), OPEN_EXISTING, FILE_FLAG_OVERLAPPED, std::ptr::null_mut()) };
    if h == INVALID_HANDLE_VALUE {
        Err(unsafe { GetLastError() })
    } else {
        Ok(Conn { h, buf: Vec::new(), raw: Vec::new() })
    }
}
fn open_r(name: &str) -> Result<Conn, u32> {
    open(name, GENERIC_READ)
}
// 보통 클라이언트처럼: 231(바쁨)이면 WaitNamedPipe(2초) 뒤 다시(최대 5번) — 쉬지 않고 열면 서버가 대기 인스턴스를 다시 만들기 전에 231이 온다(net3-busy.ps1)
fn open_r_wait(name: &str) -> Result<Conn, u32> {
    let w = wide(name);
    for _ in 0..5 {
        match open_r(name) {
            Err(PIPE_BUSY) => {
                unsafe { WaitNamedPipeW(w.as_ptr(), 2000) };
            }
            other => return other,
        }
    }
    Err(PIPE_BUSY)
}
impl Conn {
    // 한 번 읽기: Ok(바이트) / Ok(빈) = 시간 초과 / Err = 끊김
    fn read_some(&mut self, ms: u32) -> Result<Vec<u8>, u32> {
        let mut b = vec![0u8; 65536];
        let ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
        let mut ov: OVERLAPPED = OVERLAPPED::default();
        ov.hEvent = ev;
        let mut n = 0u32;
        let ok = unsafe { ReadFile(self.h, b.as_mut_ptr(), b.len() as u32, std::ptr::null_mut(), &mut ov) };
        let r = if ok != 0 || unsafe { GetLastError() } == 997 {
            if unsafe { WaitForSingleObject(ev, ms) } != 0 {
                unsafe { CancelIoEx(self.h, &ov) };
            }
            if unsafe { GetOverlappedResult(self.h, &ov, &mut n, 1) } != 0 {
                b.truncate(n as usize);
                Ok(b)
            } else {
                let e = unsafe { GetLastError() };
                if e == 995 { Ok(Vec::new()) } else { Err(e) }
            }
        } else {
            Err(unsafe { GetLastError() })
        };
        unsafe { CloseHandle(ev) };
        if let Ok(ref v) = r {
            self.raw.extend_from_slice(v);
        }
        r
    }
    // 다음 줄(심장 박동은 건너뜀)
    fn line(&mut self, ms: u64) -> Read {
        let t = Instant::now();
        loop {
            while let Some(i) = self.buf.iter().position(|&c| c == b'\n') {
                let l: Vec<u8> = self.buf.drain(..=i).collect();
                let s = String::from_utf8_lossy(&l[..l.len() - 1]).to_string();
                if s != HEARTBEAT {
                    return Read::Line(s);
                }
            }
            let left = ms.saturating_sub(t.elapsed().as_millis() as u64);
            if left == 0 {
                return Read::Timeout;
            }
            match self.read_some(left.min(500) as u32) {
                Ok(v) => self.buf.extend_from_slice(&v),
                Err(_) => return Read::Closed,
            }
        }
    }
    fn expect_line(&mut self, ms: u64, what: &str) -> String {
        match self.line(ms) {
            Read::Line(s) => s,
            Read::Timeout => panic!("assertion failed: {what} — 시간 초과"),
            Read::Closed => panic!("assertion failed: {what} — 끊김"),
        }
    }
    // 끊길 때까지 읽기 → 끊겼나
    fn drain_until_closed(&mut self, ms: u64) -> bool {
        let t = Instant::now();
        while t.elapsed() < Duration::from_millis(ms) {
            match self.read_some(200) {
                Ok(v) => self.buf.extend_from_slice(&v),
                Err(_) => return true,
            }
        }
        false
    }
}
impl Drop for Conn {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.h) };
    }
}

// 시험 쪽 파이프(선점자·SMB 전제): outbound, 기본 보안
fn create_pipe(name: &str, first: bool) -> Result<HANDLE, u32> {
    let w = wide(name);
    let mode = PIPE_ACCESS_OUTBOUND | if first { FILE_FLAG_FIRST_PIPE_INSTANCE } else { 0 };
    let h = unsafe { CreateNamedPipeW(w.as_ptr(), mode, PIPE_TYPE_BYTE | PIPE_WAIT, PIPE_UNLIMITED_INSTANCES, 4096, 0, 0, std::ptr::null()) };
    if h == INVALID_HANDLE_VALUE { Err(unsafe { GetLastError() }) } else { Ok(h) }
}

// ---------- 토큰 ----------
fn process_token() -> HANDLE {
    let mut t: HANDLE = std::ptr::null_mut();
    assert!(unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &mut t) } != 0, "프로세스 토큰");
    t
}
fn sid_string(sid: PSID) -> String {
    let mut p: *mut u16 = std::ptr::null_mut();
    unsafe { ConvertSidToStringSidW(sid, &mut p) };
    let mut n = 0;
    while unsafe { *p.add(n) } != 0 {
        n += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, n) });
    unsafe { LocalFree(p as *mut c_void) };
    s
}
fn own_sid() -> String {
    let t = process_token();
    let mut buf = vec![0u8; 512];
    let mut n = 0u32;
    assert!(unsafe { GetTokenInformation(t, TokenUser, buf.as_mut_ptr() as *mut c_void, buf.len() as u32, &mut n) } != 0);
    let tu = unsafe { &*(buf.as_ptr() as *const TOKEN_USER) };
    let s = sid_string(tu.User.Sid);
    unsafe { CloseHandle(t) };
    s
}
// Low 무결성 흉내로 f를 새 스레드에서
fn as_low<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    std::thread::spawn(move || {
        let t = process_token();
        let mut dup: HANDLE = std::ptr::null_mut();
        assert!(unsafe { DuplicateTokenEx(t, TOKEN_ALL_ACCESS, std::ptr::null(), SecurityImpersonation, TokenImpersonation, &mut dup) } != 0);
        let mut low: PSID = std::ptr::null_mut();
        let w = wide("S-1-16-4096");
        assert!(unsafe { ConvertStringSidToSidW(w.as_ptr(), &mut low) } != 0);
        let tml = TOKEN_MANDATORY_LABEL { Label: SID_AND_ATTRIBUTES { Sid: low, Attributes: 0x20 } };
        let size = std::mem::size_of::<TOKEN_MANDATORY_LABEL>() as u32 + unsafe { GetLengthSid(low) };
        assert!(unsafe { SetTokenInformation(dup, TokenIntegrityLevel, &tml as *const _ as *const c_void, size) } != 0, "Low 무결성 토큰");
        assert!(unsafe { SetThreadToken(std::ptr::null(), dup) } != 0, "Low 흉내");
        let r = f();
        unsafe {
            RevertToSelf();
            CloseHandle(dup);
            CloseHandle(t);
            LocalFree(low as *mut c_void);
        }
        r
    })
    .join()
    .unwrap()
}

// ---------- 시험 ----------

#[test]
fn p1_one_way_pipe_hello_and_events_and_client_cannot_write() {
    let name = pipe_name("p1");
    let r = rig(&name, limits());
    let c = open_r(&name);
    assert!(c.is_ok(), "읽기 열기: {:?}", c.as_ref().err());
    let mut c = c.unwrap();
    assert_eq!(c.expect_line(3000, "첫 줄"), HELLO, "첫 줄은 판 줄");
    r.publisher().publish("event-1");
    assert_eq!(c.expect_line(3000, "재생 줄"), "event-1");
    // 앱(또는 같은 사용자의 악성 프로그램)이 쓸 길이 없다 — N8·N9·M14
    assert_eq!(open(&name, GENERIC_READ | GENERIC_WRITE).err(), Some(ACCESS_DENIED), "읽기+쓰기 열기 거부");
    assert_eq!(open(&name, GENERIC_WRITE).err(), Some(ACCESS_DENIED), "쓰기 열기 거부");
}

#[test]
fn p2_low_integrity_cannot_open_even_read_only() {
    let name = pipe_name("p2");
    let _r = rig(&name, limits());
    // 긍정 전제: 같은 사용자 Medium 읽기 열기는 되고 첫 줄을 받음
    let c = open_r(&name);
    assert!(c.is_ok(), "Medium 읽기 열기");
    assert_eq!(c.unwrap().expect_line(3000, "Medium 첫 줄"), HELLO);
    let n1 = name.clone();
    let n2 = name.clone();
    assert_eq!(as_low(move || open(&n1, GENERIC_READ).err()), Some(ACCESS_DENIED), "Low 읽기 전용 열기 거부(M4)");
    assert_eq!(as_low(move || open(&n2, GENERIC_READ | GENERIC_WRITE).err()), Some(ACCESS_DENIED), "Low 읽기+쓰기 거부");
}

fn smb_paths(name: &str) -> [String; 2] {
    [format!(r"\\127.0.0.1\pipe\{}", short(name)), format!(r"\\localhost\pipe\{}", short(name))]
}
fn assert_smb_rejected(name: &str, when: &str) {
    for p in smb_paths(name) {
        match open_r(&p) {
            Err(_) => {}
            Ok(mut c) => {
                let got = matches!(c.line(1000), Read::Line(_));
                assert!(!got, "{when}: SMB 경로 {p}로 받은 줄 없음");
            }
        }
    }
}

#[test]
fn p3_smb_paths_rejected_on_every_instance() {
    // 긍정 전제: 거부 플래그 없는 시험 파이프는 SMB 경로로 열린다(G8 — 이 PC는 LanmanServer 실행 중)
    let plain = pipe_name("p3plain");
    let h = create_pipe(&plain, true);
    assert!(h.is_ok(), "시험 파이프");
    let premise = open_r(&smb_paths(&plain)[0]).map(|_| ());
    unsafe { CloseHandle(h.unwrap()) };
    assert_eq!(premise, Ok(()), "전제: 보통 파이프는 \\\\127.0.0.1 경로로 열림(아니면 판정 못함)");

    let name = pipe_name("p3");
    let _r = rig(&name, limits());
    assert_smb_rejected(&name, "연결 0번");
    for _ in 0..10 {
        let c = open_r_wait(&name);
        assert!(c.is_ok(), "로컬 연결");
        drop(c);
    }
    assert_smb_rejected(&name, "연결·끊기 10번 뒤");
    let mut held = Vec::new();
    for _ in 0..3 {
        let mut c = open_r_wait(&name).expect("로컬 연결 3개");
        assert_eq!(c.expect_line(3000, "첫 줄"), HELLO);
        held.push(c);
    }
    assert_smb_rejected(&name, "클라이언트 3개 붙은 동안");
}

// DACL에서 SYSTEM·자기 계정이 아닌 주체에 쓰기 계열 권한이 없는가(M3)
const WRITE_BITS: u32 = 0x2 | 0x4 | 0x10000 | 0x40000 | 0x80000 | 0x1000_0000 | 0x4000_0000;
#[test]
fn p4_security_descriptor_gives_others_read_only() {
    let name = pipe_name("p4");
    let _r = rig(&name, limits());
    let c = open_r(&name);
    assert!(c.is_ok(), "읽기 열기");
    let c = c.unwrap();
    let mut dacl: *mut ACL = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let e = unsafe {
        GetSecurityInfo(c.h, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, std::ptr::null_mut(), std::ptr::null_mut(), &mut dacl, std::ptr::null_mut(), &mut sd)
    };
    assert_eq!(e, 0, "SD 읽기");
    let me = own_sid();
    let mut others_read = 0;
    let mut bad = Vec::new();
    let count = unsafe { (*dacl).AceCount };
    for i in 0..count {
        let mut ace: *mut c_void = std::ptr::null_mut();
        assert!(unsafe { GetAce(dacl, i as u32, &mut ace) } != 0);
        let a = unsafe { &*(ace as *const ACCESS_ALLOWED_ACE) };
        if a.Header.AceType != 0 {
            continue;
        }
        let sid = sid_string(&a.SidStart as *const u32 as PSID);
        if sid == "S-1-5-18" || sid == me {
            continue;
        }
        if a.Mask & 0x1 != 0 {
            others_read += 1;
        }
        if a.Mask & WRITE_BITS != 0 {
            bad.push(format!("{sid}:{:#x}", a.Mask));
        }
    }
    unsafe { LocalFree(sd) };
    assert!(others_read >= 1, "긍정 전제: 수집기 계정이 아닌 앱 사용자에게 읽기가 있음");
    assert_eq!(bad, Vec::<String>::new(), "남에게 쓰기·인스턴스 추가·권한 바꾸기 없음");
    // 동작으로도: Low 흉내로 같은 이름 인스턴스 더하기 거부
    let n = name.clone();
    let low = as_low(move || create_pipe(&n, false).map(|h| unsafe { CloseHandle(h) }).err());
    assert_eq!(low, Some(ACCESS_DENIED), "Low가 같은 이름 인스턴스를 더하지 못함");
}

#[test]
fn p5_squatted_name_is_not_served_until_released() {
    let name = pipe_name("p5");
    let squat = create_pipe(&name, true);
    assert!(squat.is_ok(), "시험 선점자");
    let squat = squat.unwrap();
    let r = rig(&name, limits());
    wait_until(2000, "선점됐으면 대기 상태", || r.state() == ServerState::Waiting);
    // 선점자 인스턴스에 하나 붙고, 나머지 넷은 수집기 인스턴스가 없어 바쁨이거나 받은 줄 0(M1)
    let mut first = open_r(&name).expect("선점자 인스턴스에 연결");
    assert!(!matches!(first.line(500), Read::Line(_)), "선점자에게서 판 줄 없음");
    for i in 0..4 {
        match open_r(&name) {
            Err(e) => assert_eq!(e, PIPE_BUSY, "{i}: 수집기가 인스턴스를 더하지 않음"),
            Ok(mut c) => assert!(!matches!(c.line(500), Read::Line(_)), "{i}: 판 줄 없음"),
        }
    }
    assert!(r.log.lock().unwrap().publishers.is_empty(), "대기 중에는 원천도 안 돎");
    drop(first);
    unsafe { CloseHandle(squat) };
    // 선점자가 놓으면 이어서 연다(D-M3 (나))
    wait_until(3000, "놓은 뒤 내보냄", || r.state() == ServerState::Serving);
    let mut c = open_r(&name).expect("놓은 뒤 연결");
    assert_eq!(c.expect_line(3000, "놓은 뒤 첫 줄"), HELLO);
}

#[test]
fn p6_no_gap_for_squatting_while_clients_come_and_go() {
    let name = pipe_name("p6");
    let mut r = rig(&name, limits());
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (n2, d2) = (name.clone(), done.clone());
    let squatter = std::thread::spawn(move || {
        let mut won = 0;
        while !d2.load(Ordering::SeqCst) {
            if let Ok(h) = create_pipe(&n2, true) {
                won += 1;
                unsafe { CloseHandle(h) };
            }
        }
        won
    });
    let mut not_found = 0;
    for i in 0..200 {
        match open_r(&name) {
            Ok(mut c) => {
                if i % 2 == 0 {
                    let _ = c.line(2000);
                }
            }
            Err(FILE_NOT_FOUND) => not_found += 1,
            Err(_) => {}
        }
    }
    done.store(true, Ordering::SeqCst);
    let won = squatter.join().unwrap();
    assert_eq!(won, 0, "도는 동안 같은 이름 첫 인스턴스 만들기 성공 0(M2)");
    assert_eq!(not_found, 0, "이름이 풀린 순간(오류 2) 0");
    r.stop();
    // 긍정 전제: 수집기를 끝낸 뒤에는 같은 만들기가 성공
    let mut ok = false;
    wait_until(2000, "끝낸 뒤 이름이 풀림", || {
        if let Ok(h) = create_pipe(&name, true) {
            unsafe { CloseHandle(h) };
            ok = true;
        }
        ok
    });
}

#[test]
fn p7_client_cap_then_slot_frees() {
    let name = pipe_name("p7");
    let _r = rig(&name, HubLimits { max_clients: 8, ..limits() });
    let mut held = Vec::new();
    for i in 0..8 {
        let mut c = open_r(&name).unwrap_or_else(|e| panic!("assertion failed: {i}번째 연결 {e}"));
        assert_eq!(c.expect_line(3000, "첫 줄"), HELLO);
        held.push(c);
    }
    let mut ninth = open_r(&name).expect("9번째도 인스턴스에는 붙음");
    assert!(matches!(ninth.line(3000), Read::Closed), "9번째는 판 줄 없이 끊김(N10)");
    drop(held.pop());
    let mut got = false;
    wait_until(5000, "자리가 나면 새 연결이 판 줄을 받음", || {
        if let Ok(mut c) = open_r(&name) {
            if let Read::Line(s) = c.line(1000) {
                got = s == HELLO;
                if got {
                    held.push(c);
                }
            }
        }
        got
    });
}

#[test]
fn p8_slow_client_does_not_stall_others_and_gets_only_whole_lines() {
    let name = pipe_name("p8");
    let r = rig(&name, HubLimits { max_queue: 64 * 1024, ..limits() });
    let mut slow = open_r_wait(&name).expect("느린 클라이언트");
    let mut fast = open_r_wait(&name).expect("빠른 클라이언트");
    assert_eq!(fast.expect_line(3000, "첫 줄"), HELLO);
    let p = r.publisher();
    let lines: Vec<String> = (0..2000).map(|i| format!("line-{i:05}-{}", "y".repeat(140))).collect();
    let t = Instant::now();
    // 100줄(약 15KB)씩 20ms 간격으로 — 읽는 쪽은 따라가고, 읽지 않는 쪽만 64KiB를 넘는다
    let sent = lines.clone();
    let pubber = std::thread::spawn(move || {
        for chunk in sent.chunks(100) {
            for l in chunk {
                p.publish(l);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        p.publish("marker");
    });
    let mut got = Vec::new();
    loop {
        let l = fast.expect_line(5000, "빠른 쪽 줄");
        if l == "marker" {
            break;
        }
        got.push(l);
    }
    pubber.join().unwrap();
    assert!(t.elapsed() < Duration::from_secs(5), "빠른 쪽은 표식을 5초 안에: {:?}", t.elapsed());
    assert_eq!(got, lines, "빠른 쪽은 2000줄을 차례대로");
    // 느린 쪽: 이제 읽으면 끊김으로 끝나고, 끝난 줄은 모두 원본 줄 그대로(M9)
    assert!(slow.drain_until_closed(5000), "느린 쪽은 끊김(밀린 몫 상한)");
    let text = String::from_utf8_lossy(&slow.raw).to_string();
    let whole: Vec<&str> = text.split_inclusive('\n').filter(|l| l.ends_with('\n')).map(|l| l.trim_end_matches('\n')).collect();
    assert!(!whole.is_empty(), "긍정 전제: 느린 쪽도 앞부분은 받음");
    for l in whole {
        assert!(l == HELLO || l == HEARTBEAT || lines.iter().any(|o| o == l), "섞이거나 잘린 줄 없음: {:.60}", l);
    }
}

#[test]
fn p9_source_stops_when_last_client_leaves_even_if_idle() {
    let name = pipe_name("p9");
    let r = rig(&name, limits());
    let mut c = open_r(&name).expect("연결");
    assert_eq!(c.expect_line(3000, "첫 줄"), HELLO);
    wait_until(3000, "붙으면 원천 돎", || r.hub.running());
    drop(c);
    wait_until(3000, "줄이 없어도 마지막이 떠나면 원천 멈춤(M12·N39)", || !r.hub.running());
    let l = r.log.lock().unwrap();
    assert_eq!((l.starts, l.stops), (1, 1));
}

#[test]
fn p10_connect_churn_keeps_one_source_and_delivers_once() {
    let name = pipe_name("p10");
    let r = rig(&name, limits());
    for i in 0..200 {
        if let Ok(mut c) = open_r_wait(&name) {
            if i % 3 == 0 {
                let _ = c.line(2000);
            }
        }
    }
    let mut f = open_r_wait(&name).expect("마지막 클라이언트");
    assert_eq!(f.expect_line(3000, "첫 줄"), HELLO);
    wait_until(3000, "원천 돎", || r.hub.running());
    r.publisher().publish("marker-once");
    assert_eq!(f.expect_line(3000, "표식"), "marker-once");
    assert!(matches!(f.line(1000), Read::Timeout), "표식은 정확히 한 번");
    assert_eq!(r.log.lock().unwrap().overlap, 0, "원천이 겹쳐 돈 적 없음(M11)");
    drop(f);
    wait_until(5000, "모두 떠나면 멈춤", || !r.hub.running());
    let l = r.log.lock().unwrap();
    assert_eq!(l.starts, l.stops, "시작과 멈춤 수가 같음");
}

#[test]
fn p11_stop_closes_clients_and_frees_name() {
    let name = pipe_name("p11");
    let mut r = rig(&name, limits());
    let mut c = open_r(&name).expect("연결");
    assert_eq!(c.expect_line(3000, "첫 줄"), HELLO);
    let t = Instant::now();
    r.stop();
    assert!(c.drain_until_closed(2000), "붙어 있던 클라이언트 읽기가 끝남(M15)");
    assert!(t.elapsed() < Duration::from_secs(3));
    wait_until(2000, "끝낸 뒤 이름 없음", || open_r(&name).err() == Some(FILE_NOT_FOUND));
    assert!(r.hub.attach().is_none(), "끝낸 뒤 허브도 닫힘");
}
