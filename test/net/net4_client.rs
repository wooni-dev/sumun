// [NET-4] 앱 쪽 수집기 클라이언트(사례 docs/ai/net4-cases.md A1 ⓑ·A2~A13·A16·A19·A20, net-cases N1·N7·N11·N12. 결정 D7·D8·D-A1~D-A9).
// 판정·줄 해석은 순수 함수와 가짜 OS 사실로, 열기·흉내 수준·읽기·다시 붙기는 시험 안에서 만든 파이프 서버로 본다.
// 실제 OS 사실은 읽기만(서비스 관리자 질문·자기 프로세스·자기 파이프). 이 PC에는 수집기 서비스가 없다(전제 — 있으면 실패로 알림).
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use sumun::core::collector::{raw_event_line, Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO, RELEASE_PIPE};
use sumun::core::net_client::{
    classify, closed_state, judge, target, Facts, LineReader, Msg, NetState, Service, Session, Step, Target, MAX_LINE, TEST_PIPE_ENV,
};
use sumun::core::net_client_win::{
    connect_once, open_pipe, pipe_owner, same_file_as, server_pid, service_state, service_state_of, spawn, Os, Outcome, PipeHandle, Sink, WinOs,
};
use sumun::core::netconn::RawEvent;
use sumun::core::route::Owner;
use sumun::core::service::SERVICE_SID;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::{GetTokenInformation, RevertToSelf, TokenImpersonationLevel, TOKEN_QUERY};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, ReadFile, WriteFile, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING, PIPE_ACCESS_DUPLEX, SECURITY_IMPERSONATION, SECURITY_SQOS_PRESENT,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, ImpersonateNamedPipeClient, PeekNamedPipe, WaitNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE,
    PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThread, OpenThreadToken};

const LS: &str = "S-1-5-19";
const USER: &str = "S-1-5-21-147334141-197386977-3061153695-1001";

fn ev(image: &str) -> RawEvent {
    let mut data = BTreeMap::new();
    data.insert("ProcessID".to_string(), "5000".to_string());
    data.insert("ImageName".to_string(), image.to_string());
    RawEvent { provider: "Microsoft-Windows-Kernel-Process".into(), id: 1, header_pid: 4, data }
}
fn ev_line(image: &str) -> String {
    raw_event_line(&ev(image)).unwrap()
}

// ---- 상태 문구·대상 고르기 ----

#[test]
fn a14_d_a4_state_texts_are_fixed_and_distinct() {
    assert_eq!(NetState::Connected.text(), "연결됨");
    assert_eq!(NetState::NoCollector.text(), "수집기 없음");
    assert_eq!(NetState::VerifyFailed.text(), "수집기 확인 실패");
    assert_eq!(NetState::VersionMismatch.text(), "수집기 판이 다름");
    assert_eq!(NetState::StartFailed.text(), "수집기 시작 못함");
    assert_eq!(NetState::Busy.text(), "수집기 바쁨");
}

#[test]
fn a18_a19_a20_target_choice() {
    let os = |s: &str| OsString::from(s);
    // 릴리스: 무엇을 주어도 릴리스 이름
    for v in [r"\\.\pipe\sumun-x", r"\\.\pipe\sumun-collector", "", "anything"] {
        assert_eq!(target(false, Some(&os(v))), Target::Release, "릴리스 + {v:?}");
    }
    assert_eq!(target(false, None), Target::Release);
    assert_eq!(Target::Release.pipe(), Some(RELEASE_PIPE));
    // 디버그 + 값 없음 = 릴리스 이름(D7 판정 — A20)
    assert_eq!(target(true, None), Target::Release);
    // 디버그 + 시험 이름(수집기가 받는 꼴 — K10)
    let ok = r"\\.\pipe\sumun-net-t-1234-ab12cd34";
    assert_eq!(target(true, Some(&os(ok))), Target::Debug(ok.to_string()));
    assert_eq!(Target::Debug(ok.to_string()).pipe(), Some(ok));
    // 디버그 + 받지 않는 값(A19·D-A9)
    for v in [r"\\host\pipe\sumun-x", r"\\127.0.0.1\pipe\sumun-x", r"\\localhost\pipe\sumun-x", r"\\?\pipe\sumun-x", r"\\.\pipe\sumun-x\..\..\C:\f",
        r"\\.\pipe\sumun-collector", r"\\.\PIPE\SUMUN-COLLECTOR", r"\\.\pipe\Sumun-Collector", "", " ", r" \\.\pipe\sumun-x", r"\\.\pipe\sumun-x ", r"\\.\pipe\other",
        r"\\.\pipe\sumun-", r"\\.\pipe\sumun-a_b", r"\\.\pipe\sumun-a.b", "sumun-x"]
    {
        assert_eq!(target(true, Some(&os(v))), Target::Rejected, "디버그 거부: {v:?}");
    }
    let long = format!(r"\\.\pipe\sumun-{}", "a".repeat(65));
    assert_eq!(target(true, Some(&os(&long))), Target::Rejected, "65자");
    let max = format!(r"\\.\pipe\sumun-{}", "a".repeat(64));
    assert_eq!(target(true, Some(&os(&max))), Target::Debug(max.clone()), "64자(긍정 전제)");
    let bad = OsString::from_wide(&[0x5c, 0x5c, 0x2e, 0x5c, 0xd800]);
    assert_eq!(target(true, Some(&bad)), Target::Rejected, "유니코드가 아닌 값");
    assert_eq!(Target::Rejected.pipe(), None);
    assert_eq!(TEST_PIPE_ENV, "SUMUN_TEST_COLLECTOR_PIPE");
}

// ---- 판정 ----

fn real_facts(pid: u32) -> Facts {
    Facts { service: Service::Running(pid), server_pid: Ok(pid), owner: Ok(LS.to_string()), same_file: Ok(true) }
}

#[test]
fn a1_a2_a3_a5_release_judge() {
    let r = Target::Release;
    assert!(judge(&r, &real_facts(1234)), "긍정 전제: 진짜와 같은 사실");
    assert!(judge(&r, &Facts { owner: Ok(SERVICE_SID.to_string()), ..real_facts(1234) }), "주인 = 서비스 SID도 받음(D-A1)");
    let bad: Vec<(&str, Facts)> = vec![
        ("서비스 없음 1060", Facts { service: Service::NotInstalled, ..real_facts(1234) }),
        ("서비스 멈춤", Facts { service: Service::Stopped, ..real_facts(1234) }),
        ("서비스 시작 중", Facts { service: Service::Pending, ..real_facts(1234) }),
        ("서비스 질문 실패", Facts { service: Service::Unknown(5), ..real_facts(1234) }),
        ("서버 PID ≠ 서비스 PID", Facts { server_pid: Ok(999), ..real_facts(1234) }),
        ("서버 PID 실패", Facts { server_pid: Err(1), ..real_facts(1234) }),
        ("주인 = 사용자(A3)", Facts { owner: Ok(USER.to_string()), ..real_facts(1234) }),
        ("주인 = BA", Facts { owner: Ok("S-1-5-32-544".to_string()), ..real_facts(1234) }),
        ("주인 = 다른 서비스 SID", Facts { owner: Ok("S-1-5-80-0".to_string()), ..real_facts(1234) }),
        ("주인 읽기 실패", Facts { owner: Err(5), ..real_facts(1234) }),
        ("다른 파일(A2·A6)", Facts { same_file: Ok(false), ..real_facts(1234) }),
        ("경로 읽기 실패 31·5(A5)", Facts { same_file: Err(31), ..real_facts(1234) }),
    ];
    for (tag, f) in bad {
        assert!(!judge(&r, &f), "거부: {tag}");
    }
    for pid in [0u32, 4, 65279] {
        assert!(!judge(&r, &real_facts(pid)), "PID {pid} 거부");
    }
    assert!(!judge(&Target::Rejected, &real_facts(1234)), "거부된 대상은 늘 거부");
}

#[test]
fn a20_debug_judge_is_same_file_only() {
    let d = Target::Debug(r"\\.\pipe\sumun-x".into());
    let f = Facts { service: Service::NotInstalled, server_pid: Ok(4321), owner: Ok(USER.to_string()), same_file: Ok(true) };
    assert!(judge(&d, &f), "긍정 전제: 앱 옆 수집기");
    assert!(!judge(&d, &Facts { same_file: Ok(false), ..f.clone() }), "다른 실행 파일(node 등)");
    assert!(!judge(&d, &Facts { same_file: Err(31), ..f.clone() }), "끝난 PID(A3 디버그)");
    assert!(!judge(&d, &Facts { server_pid: Err(1), ..f.clone() }));
    assert!(!judge(&d, &Facts { server_pid: Ok(0), ..f.clone() }));
}

#[test]
fn a14_a15_closed_state_table() {
    let r = Target::Release;
    assert_eq!(closed_state(&r, Service::NotInstalled, 2), NetState::NoCollector);
    assert_eq!(closed_state(&r, Service::Stopped, 2), NetState::NoCollector);
    assert_eq!(closed_state(&r, Service::Pending, 2), NetState::NoCollector);
    assert_eq!(closed_state(&r, Service::Running(10), 2), NetState::NoCollector);
    assert_eq!(closed_state(&r, Service::Running(10), 231), NetState::Busy);
    assert_eq!(closed_state(&r, Service::NotInstalled, 231), NetState::VerifyFailed, "서비스 없는데 바쁨 = 남이 쥠(D-A5)");
    assert_eq!(closed_state(&r, Service::Running(10), 5), NetState::VerifyFailed);
    assert_eq!(closed_state(&r, Service::Unknown(5), 2), NetState::NoCollector);
    let d = Target::Debug(r"\\.\pipe\sumun-x".into());
    assert_eq!(closed_state(&d, Service::NotInstalled, 2), NetState::NoCollector);
    assert_eq!(closed_state(&d, Service::NotInstalled, 231), NetState::Busy);
    assert_eq!(closed_state(&d, Service::NotInstalled, 5), NetState::VerifyFailed);
    assert_eq!(closed_state(&Target::Rejected, Service::NotInstalled, 2), NetState::VerifyFailed);
}

// ---- 줄 해석 ----

#[test]
fn a11_a12_classify_lines() {
    assert_eq!(classify(HELLO), Msg::Hello);
    assert_eq!(classify(HEARTBEAT), Msg::Heartbeat);
    assert_eq!(classify(&ev_line("MARK-1")), Msg::Event(ev("MARK-1")));
    assert_eq!(classify(r#"{"lost":3,"unowned":4}"#), Msg::Status { lost: 3, unowned: 4 });
    assert_eq!(classify(r#"{"collector_error":"start","code":5}"#), Msg::StartFailed(5));
    // 이스케이프된 숨은 문자·NUL이 든 정상 꼴은 받음(표시는 NET-6)
    let mut e = ev("x");
    e.data.insert("ImageName".into(), "a\u{0}b\u{202e}c".into());
    assert_eq!(classify(&raw_event_line(&e).unwrap()), Msg::Event(e));
    let nest = format!("{}{}", "[".repeat(10_000), "]".repeat(10_000));
    for bad in [
        r#"{"sumun_collector":2}"#,
        r#"{"sumun_collector":1.0}"#,
        r#"{"sumun_collector":"1"}"#,
        r#"{"sumun_collector":true}"#,
        r#"{"sumun_collector":1,"x":1}"#,
        r#" {"sumun_collector":1}"#,
        "{\"sumun_collector\":1}\r",
        r#"{"hb":2}"#,
        r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":4,"data":{"PID":"100","PID":"200"}}"#,
        r#"{"provider":"Microsoft-Windows-Kernel-Process","id":4294967296,"header_pid":4,"data":{}}"#,
        r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":-1,"data":{}}"#,
        r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":"4","data":{}}"#,
        r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":4,"data":{"a":1}}"#,
        r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":4,"data":{},"x":1}"#,
        r#"{"provider":"\ud800","id":1,"header_pid":4,"data":{}}"#,
        r#"{"lost":18446744073709551616,"unowned":1}"#,
        r#"{"lost":1,"unowned":-1}"#,
        r#"{"lost":1}"#,
        r#"{"collector_error":"start","code":"x"}"#,
        r#"{"collector_error":"other","code":5}"#,
        "",
        "garbage",
        &nest,
    ] {
        assert_eq!(classify(bad), Msg::Bad, "버림: {}", &bad[..bad.len().min(80)]);
    }
}

#[test]
fn a12_session_requires_exact_hello_first() {
    let mut s = Session::new();
    assert_eq!(s.take(Msg::Hello), Step::Hello);
    assert_eq!(s.take(Msg::Heartbeat), Step::Ignore);
    assert_eq!(s.take(Msg::Event(ev("M"))), Step::Event(ev("M")));
    assert_eq!(s.take(Msg::Status { lost: 1, unowned: 2 }), Step::Status { lost: 1, unowned: 2 });
    assert_eq!(s.take(Msg::StartFailed(5)), Step::StartFailed(5));
    assert_eq!(s.take(Msg::Hello), Step::Drop, "판 줄 두 번");
    assert_eq!(s.take(Msg::Bad), Step::Drop);
    for first in [Msg::Event(ev("M")), Msg::Heartbeat, Msg::Bad, Msg::Status { lost: 0, unowned: 0 }, Msg::StartFailed(1)] {
        let mut s = Session::new();
        assert_eq!(s.take(first.clone()), Step::Mismatch, "첫 줄 {first:?}");
    }
}

#[test]
fn a10_line_reader_limits() {
    let mut r = LineReader::new();
    let normal = format!("{}\n", ev_line("OK-1"));
    assert_eq!(r.push(normal.as_bytes()), vec![ev_line("OK-1")], "긍정 전제: 정상 줄");
    // 나눠 온 줄
    let (a, b) = normal.split_at(10);
    assert!(r.push(a.as_bytes()).is_empty());
    assert_eq!(r.push(b.as_bytes()), vec![ev_line("OK-1")]);
    // 줄바꿈 없는 64MiB: 버퍼는 상한 근처까지만, 한 줄 버림, 그 뒤 정상 줄
    let chunk = vec![b'a'; 1 << 20];
    let mut max_buf = 0;
    for _ in 0..64 {
        assert!(r.push(&chunk).is_empty());
        max_buf = max_buf.max(r.buffered());
    }
    assert!(max_buf <= MAX_LINE, "버퍼 {max_buf}");
    assert_eq!(r.push(format!("\n{normal}").as_bytes()), vec![ev_line("OK-1")], "넘친 줄 뒤 정상 줄");
    assert_eq!(r.dropped(), 1);
    // 깨진 UTF-8 줄은 버림, 뒤 줄은 받음
    let mut bytes = vec![0xff, 0xfe, b'x', b'\n'];
    bytes.extend_from_slice(normal.as_bytes());
    assert_eq!(r.push(&bytes), vec![ev_line("OK-1")]);
    assert_eq!(r.dropped(), 2);
    // 가장 긴 진짜 줄(4바이트 글자 64KiB를 이스케이프 — K9)은 버리지 않음
    let mut e = ev("x");
    e.data.insert("ImageName".into(), "😀".repeat(16 * 1024));
    let long = raw_event_line(&e).unwrap();
    assert!(long.len() > 190_000 && long.len() < MAX_LINE);
    assert_eq!(r.push(format!("{long}\n").as_bytes()), vec![long]);
    assert_eq!(MAX_LINE, 1 << 20);
}

// ---- 시험 파이프 서버(이 시험 프로세스가 서버) ----

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn test_pipe(tag: &str) -> String {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    format!(r"\\.\pipe\sumun-net4t-{}-{}-{tag}", std::process::id(), nanos % 1_000_000_000)
}

struct H(usize);
impl H {
    fn h(&self) -> HANDLE {
        self.0 as HANDLE
    }
}
impl Drop for H {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.h()) };
    }
}

fn instance(name: &str) -> H {
    let w = wide(name);
    let h = unsafe {
        CreateNamedPipeW(w.as_ptr(), PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT, PIPE_UNLIMITED_INSTANCES, 65536, 65536, 0, std::ptr::null())
    };
    assert_ne!(h, INVALID_HANDLE_VALUE, "시험 파이프 만들기");
    H(h as usize)
}

fn accept(h: &H) -> bool {
    unsafe { ConnectNamedPipe(h.h(), std::ptr::null_mut()) != 0 || GetLastError() == 535 }
}

fn put(h: &H, b: &[u8]) -> bool {
    let mut n = 0u32;
    unsafe { WriteFile(h.h(), b.as_ptr(), b.len() as u32, &mut n, std::ptr::null_mut()) != 0 }
}

fn avail(h: &H) -> u32 {
    let mut a = 0u32;
    unsafe { PeekNamedPipe(h.h(), std::ptr::null_mut(), 0, std::ptr::null_mut(), &mut a, std::ptr::null_mut()) };
    a
}

/// 서버 쪽 흉내 수준: 흉내 실패면 None, 아니면 토큰 수준(0 익명·1 식별·2 흉내·3 위임)
fn imperson_level(h: &H) -> Option<i32> {
    if unsafe { ImpersonateNamedPipeClient(h.h()) } == 0 {
        return None;
    }
    let mut t: HANDLE = std::ptr::null_mut();
    let mut level = -1i32;
    if unsafe { OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, 1, &mut t) } != 0 {
        let mut n = 0u32;
        unsafe { GetTokenInformation(t, TokenImpersonationLevel, &mut level as *mut i32 as *mut _, 4, &mut n) };
        unsafe { CloseHandle(t) };
    } else {
        level = 0;
    }
    unsafe { RevertToSelf() };
    Some(level)
}

#[test]
fn a7_app_opens_with_identification_and_writes_nothing() {
    let name = test_pipe("a7");
    let s = instance(&name);
    let t = thread::spawn({
        let name = name.clone();
        move || open_pipe(&name)
    });
    let client = t.join().unwrap().expect("앱 열기 함수로 열림");
    assert!(accept(&s));
    thread::sleep(Duration::from_millis(300));
    assert_eq!(avail(&s), 0, "앱이 쓴 바이트 0");
    let lvl = imperson_level(&s);
    assert!(lvl.is_none() || lvl <= Some(1), "가짜 서버가 얻는 수준 ≤ 식별: {lvl:?}");
    drop(client);
    // 긍정 전제: 흉내 수준으로 열고 한 바이트 쓰는 클라이언트면 시험이 수준 2를 읽는다
    let name2 = test_pipe("a7p");
    let s2 = instance(&name2);
    let t2 = thread::spawn({
        let name2 = name2.clone();
        move || {
            let w = wide(&name2);
            let h = unsafe {
                CreateFileW(w.as_ptr(), FILE_GENERIC_READ | FILE_GENERIC_WRITE, 0, std::ptr::null(), OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IMPERSONATION, std::ptr::null_mut())
            };
            assert_ne!(h, INVALID_HANDLE_VALUE);
            let mut n = 0u32;
            unsafe { WriteFile(h, b"x".as_ptr(), 1, &mut n, std::ptr::null_mut()) };
            H(h as usize)
        }
    });
    assert!(accept(&s2));
    let c2 = t2.join().unwrap();
    let mut b = [0u8; 1];
    let mut n = 0u32;
    unsafe { ReadFile(s2.h(), b.as_mut_ptr(), 1, &mut n, std::ptr::null_mut()) };
    assert_eq!(imperson_level(&s2), Some(2), "긍정 전제: 흉내 수준 2를 시험이 읽음");
    drop(c2);
}

// 가짜 OS 사실: 디버그 판정에 쓰는 사실만 바꾼다. 부른 차례를 기록
#[derive(Clone)]
struct FakeOs {
    accept: Arc<Mutex<bool>>,
    calls: Arc<Mutex<Vec<&'static str>>>,
}
impl FakeOs {
    fn new(accept: bool) -> FakeOs {
        FakeOs { accept: Arc::new(Mutex::new(accept)), calls: Arc::default() }
    }
    fn set(&self, a: bool) {
        *self.accept.lock().unwrap() = a;
    }
    fn facts_calls(&self) -> usize {
        self.calls.lock().unwrap().iter().filter(|c| **c == "facts").count()
    }
}
impl Os for FakeOs {
    fn service(&mut self) -> Service {
        self.calls.lock().unwrap().push("service");
        Service::NotInstalled
    }
    fn facts(&mut self, pipe: &PipeHandle, _expected: &Path) -> Facts {
        self.calls.lock().unwrap().push("facts");
        let pid = server_pid(pipe).unwrap_or(0);
        Facts { service: Service::NotInstalled, server_pid: Ok(pid.max(100)), owner: Ok(USER.into()), same_file: Ok(*self.accept.lock().unwrap()) }
    }
}

#[derive(Default)]
struct RecSt {
    states: Vec<NetState>,
    events: Vec<RawEvent>,
    status: Vec<(u64, u64)>,
    dropped: u64,
}
#[derive(Clone, Default)]
struct Rec(Arc<Mutex<RecSt>>);
impl Sink for Rec {
    fn state(&self, s: NetState) {
        self.0.lock().unwrap().states.push(s);
    }
    fn event(&self, e: RawEvent) {
        self.0.lock().unwrap().events.push(e);
    }
    fn status(&self, lost: u64, unowned: u64) {
        self.0.lock().unwrap().status.push((lost, unowned));
    }
    fn dropped(&self, n: u64) {
        self.0.lock().unwrap().dropped = n;
    }
}
impl Rec {
    fn last(&self) -> Option<NetState> {
        self.0.lock().unwrap().states.last().copied()
    }
    fn marks(&self, m: &str) -> usize {
        self.0.lock().unwrap().events.iter().filter(|e| e.data.get("ImageName").map(|s| s.as_str()) == Some(m)).count()
    }
}

fn wait_until(ms: u64, f: impl Fn() -> bool) -> bool {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        if f() {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    f()
}

// 서버: 연결마다 script를 부른다(연결 수를 센다). stop이면 끝
fn serve_loop(name: String, stop: Arc<AtomicBool>, count: Arc<Mutex<usize>>, script: impl Fn(&H, usize) + Send + 'static) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            let s = instance(&name);
            if !accept(&s) {
                continue;
            }
            if stop.load(Ordering::SeqCst) {
                break;
            }
            let n = {
                let mut c = count.lock().unwrap();
                *c += 1;
                *c
            };
            script(&s, n);
            unsafe { DisconnectNamedPipe(s.h()) };
        }
    })
}

fn wake(name: &str) {
    let _ = open_pipe(name);
}

#[test]
fn a9_a4_judged_handle_only_and_no_read_before_judge() {
    let name = test_pipe("a9");
    let stop = Arc::new(AtomicBool::new(false));
    let count = Arc::new(Mutex::new(0usize));
    let srv = serve_loop(name.clone(), stop.clone(), count.clone(), |s, _| {
        let mut buf = format!("{HELLO}\n").into_bytes();
        for _ in 0..2000 {
            buf.extend_from_slice(format!("{}\n", ev_line("MARK-A9")).as_bytes());
        }
        put(s, &buf);
        thread::sleep(Duration::from_millis(1500));
    });
    // 시험 서버가 파이프 인스턴스를 만들 때까지 기다림(서버 준비 전 열기 방지 — 기대값 그대로)
    let wn = wide(&name);
    assert!(wait_until(2000, || unsafe { WaitNamedPipeW(wn.as_ptr(), 0) } != 0), "시험 파이프 준비");
    // 거부 판정: 표식 0, 상태 확인 실패, 연결 하나에 판정 하나
    let os = FakeOs::new(false);
    let mut o = os.clone();
    let rec = Rec::default();
    match connect_once(&Target::Debug(name.clone()), Path::new("x"), &mut o) {
        Outcome::State(s) => assert_eq!(s, NetState::VerifyFailed),
        Outcome::Accepted(_) => panic!("거부되어야"),
    }
    assert_eq!(os.facts_calls(), 1);
    let c = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(os.clone()), Box::new(rec.clone()));
    thread::sleep(Duration::from_millis(2500));
    assert_eq!(rec.marks("MARK-A9"), 0, "판정 전·거부 뒤 읽은 줄 0");
    assert_eq!(rec.last(), Some(NetState::VerifyFailed));
    let conns = *count.lock().unwrap();
    assert!(os.facts_calls() >= conns && conns >= 2, "연결마다 판정(연결 {conns}, 판정 {})", os.facts_calls());
    // 받는 판으로 바꾸면 표식이 들어옴(긍정 전제) — 판정에 쓴 연결 수 = 판정 수(다시 열지 않음)
    os.set(true);
    assert!(wait_until(5000, || rec.marks("MARK-A9") >= 2000), "받는 판 표식 {}", rec.marks("MARK-A9"));
    assert!(wait_until(3000, || rec.last() == Some(NetState::Connected) || rec.0.lock().unwrap().states.contains(&NetState::Connected)));
    c.stop();
    stop.store(true, Ordering::SeqCst);
    wake(&name);
    srv.join().unwrap();
    assert_eq!(*count.lock().unwrap(), os.facts_calls(), "판정 뒤 같은 이름을 다시 여는 일 0");
}

#[test]
fn a12_a11_a13_a16_spawn_session_stall_reconnect() {
    let name = test_pipe("a13");
    let stop = Arc::new(AtomicBool::new(false));
    let count = Arc::new(Mutex::new(0usize));
    // 1번째 연결: 판 줄·이상한 줄·표식·상태·심장 박동 4초 → 조용 7초(멈춤). 2번째: 판 줄 없이 이벤트(판 다름). 3번째: 정상
    let srv = serve_loop(name.clone(), stop.clone(), count.clone(), |s, n| match n {
        1 => {
            let mut b = format!("{HELLO}\n").into_bytes();
            b.extend_from_slice(b"garbage\n{\"sumun_collector\":1}\n");
            b.extend_from_slice(format!("{}\n", ev_line("MARK-1")).as_bytes());
            b.extend_from_slice(b"{\"lost\":7,\"unowned\":8}\n");
            put(s, &b);
            for _ in 0..4 {
                thread::sleep(Duration::from_secs(1));
                put(s, format!("{HEARTBEAT}\n").as_bytes());
            }
            thread::sleep(Duration::from_secs(7));
        }
        2 => {
            put(s, format!("{}\n{HELLO}\n", ev_line("MARK-2")).as_bytes());
            thread::sleep(Duration::from_secs(2));
        }
        _ => {
            put(s, format!("{HELLO}\n{}\n", ev_line("MARK-3")).as_bytes());
            thread::sleep(Duration::from_secs(3));
        }
    });
    let rec = Rec::default();
    let os = FakeOs::new(true);
    let c = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(os), Box::new(rec.clone()));
    assert!(wait_until(3000, || rec.marks("MARK-1") == 1), "판 줄 뒤 표식");
    assert_eq!(rec.last(), Some(NetState::Connected));
    assert_eq!(rec.0.lock().unwrap().status, vec![(7, 8)]);
    assert!(rec.0.lock().unwrap().dropped >= 2, "이상한 줄·판 줄 두 번 버림 셈");
    // 심장 박동만 오는 동안 연결됨 유지
    thread::sleep(Duration::from_secs(3));
    assert_eq!(rec.last(), Some(NetState::Connected), "심장 박동 동안 연결됨");
    // 조용해진 뒤 5초(+여유)면 연결됨이 아님(A13)
    assert!(wait_until(9000, || rec.last() != Some(NetState::Connected)), "멈춤 판정");
    // 2번째 연결: 판 줄 없이 이벤트 → 판 다름, 그 표식 0
    assert!(wait_until(8000, || rec.0.lock().unwrap().states.contains(&NetState::VersionMismatch)), "판 다름");
    assert_eq!(rec.marks("MARK-2"), 0, "판 줄 앞 이벤트 0");
    // 3번째: 다시 붙음(A16)
    assert!(wait_until(10000, || rec.marks("MARK-3") == 1), "다시 붙어 표식");
    c.stop();
    stop.store(true, Ordering::SeqCst);
    wake(&name);
    srv.join().unwrap();
}

// 계정 줄을 보내는 원천(A8)
struct AcctSource {
    sid: String,
    run: Arc<AtomicBool>,
}
impl Source for AcctSource {
    fn start(&mut self, out: Publisher) {
        let (sid, run) = (self.sid.clone(), self.run.clone());
        run.store(true, Ordering::SeqCst);
        thread::spawn(move || {
            while run.load(Ordering::SeqCst) {
                out.publish_to(&ev_line("MARK-A8"), &Owner::Account(sid.clone()));
                thread::sleep(Duration::from_millis(200));
            }
        });
    }
    fn stop(&mut self) {
        self.run.store(false, Ordering::SeqCst);
    }
}

#[test]
fn a8_identified_client_gets_account_rows_from_real_pipe_server() {
    let sid = sumun::core::svc_win::own_token_facts().expect("내 토큰").user;
    let name = test_pipe("a8");
    let hub = Hub::new(Box::new(AcctSource { sid, run: Arc::default() }), HubLimits::default());
    let server = sumun::core::pipe_server::serve(&name, hub, Duration::from_secs(1)).expect("파이프 서버");
    let rec = Rec::default();
    let c = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(FakeOs::new(true)), Box::new(rec.clone()));
    assert!(wait_until(5000, || rec.marks("MARK-A8") >= 1), "앱 열기 함수로 계정 줄을 받음");
    c.stop();
    // 긍정 전제: SQOS 없이 연 클라이언트는 같은 표식 0
    let w = wide(&name);
    let h = unsafe { CreateFileW(w.as_ptr(), FILE_GENERIC_READ, 0, std::ptr::null(), OPEN_EXISTING, 0, std::ptr::null_mut()) };
    assert_ne!(h, INVALID_HANDLE_VALUE, "SQOS 없는 열기");
    let h = H(h as usize);
    let mut got = Vec::new();
    let end = Instant::now() + Duration::from_secs(2);
    while Instant::now() < end {
        let a = avail(&h);
        if a > 0 {
            let mut b = vec![0u8; a as usize];
            let mut n = 0u32;
            unsafe { ReadFile(h.h(), b.as_mut_ptr(), a, &mut n, std::ptr::null_mut()) };
            got.extend_from_slice(&b[..n as usize]);
        }
        thread::sleep(Duration::from_millis(50));
    }
    let text = String::from_utf8_lossy(&got);
    assert!(text.starts_with(HELLO), "SQOS 없는 클라이언트도 판 줄은 받음: {text:.80}");
    assert!(!text.contains("MARK-A8"), "SQOS 없으면 계정 줄 0");
    drop(h);
    server.stop();
}

// ---- 실제 OS 사실(읽기만) ----

#[test]
fn a1_a5_a6_real_os_facts_read_only() {
    // 서비스 관리자: 있는 서비스는 Running(pid), 수집기는 이 PC에 없음
    match service_state_of("EventLog") {
        Service::Running(p) => assert!(p > 4, "EventLog PID {p}"),
        s => panic!("EventLog 상태: {s:?}"),
    }
    assert_eq!(service_state(), Service::NotInstalled, "전제: 이 PC에 수집기 서비스 없음(1060)");
    assert_eq!(service_state_of("sumun-net4-none-xyz"), Service::NotInstalled);
    // 자기 파이프: 서버 PID = 나, 주인 = 내 계정(LS·서비스 SID 아님)
    let name = test_pipe("facts");
    let s = instance(&name);
    let t = thread::spawn({
        let name = name.clone();
        move || open_pipe(&name)
    });
    let p = t.join().unwrap().expect("열기");
    assert!(accept(&s));
    assert_eq!(server_pid(&p), Ok(unsafe { GetCurrentProcessId() }));
    let owner = pipe_owner(&p).expect("주인 읽기");
    assert!(owner.starts_with("S-1-5-") && owner != LS && owner != SERVICE_SID, "주인 {owner}");
    // 같은 파일: 내 실행 파일(대소문자·짧은 이름 표기 포함)은 같음, 다른 파일은 다름, 끝난 PID는 실패
    let me = std::env::current_exe().unwrap();
    let pid = unsafe { GetCurrentProcessId() };
    assert_eq!(same_file_as(pid, &me), Ok(true), "자기 실행 파일");
    assert_eq!(same_file_as(pid, &PathBuf::from(me.to_string_lossy().to_uppercase())), Ok(true), "대소문자만 다른 표기");
    let sys = PathBuf::from(std::env::var("SystemRoot").unwrap()).join(r"System32\whoami.exe");
    assert_eq!(same_file_as(pid, &sys), Ok(false), "다른 파일");
    assert!(same_file_as(pid, &me.with_extension("nope")).is_err() || same_file_as(pid, &me.with_extension("nope")) == Ok(false), "없는 기대 파일은 같지 않음");
    let mut child = std::process::Command::new(&sys).stdout(std::process::Stdio::null()).spawn().unwrap();
    let dead = child.id();
    child.wait().unwrap();
    assert!(!matches!(same_file_as(dead, &sys), Ok(true)), "끝난 PID는 같다고 하지 않음");
    drop(p);
    // 실제 판정(릴리스 대상, 실제 OS): 이름 없음 → 수집기 없음
    let exp = PathBuf::from("C:\\nowhere\\sumun-collector.exe");
    match connect_once(&Target::Release, &exp, &mut WinOs) {
        Outcome::State(s) => assert_eq!(s, NetState::NoCollector, "서비스 없음 + 이름 없음"),
        Outcome::Accepted(_) => panic!("받으면 안 됨"),
    }
    // 일반 사용자가 릴리스 이름을 선점(A1 ⓐ의 라이브러리판) → 확인 실패
    let fake = instance(RELEASE_PIPE);
    let t = thread::spawn(move || {
        let r = connect_once(&Target::Release, &exp, &mut WinOs);
        matches!(r, Outcome::State(NetState::VerifyFailed))
    });
    assert!(accept(&fake));
    assert!(t.join().unwrap(), "선점 가짜 → 수집기 확인 실패");
    assert_eq!(avail(&fake), 0, "앱이 가짜에 쓴 바이트 0");
}
