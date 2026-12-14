// [NET-9] 회귀 — 구현 전에도 통과해야 하는 받아들이기 사례(docs/ai/net9-cases.md AF2④·AF10·AF11·AF12·AF13·AF19). red 대상 밖(O9).
// 고침(기다림을 고리 밖으로, 신원 모름 기다림 없앰)이 정상 다시 붙기·상한·이름 지키기·신원 분류·종료를 깨지 않는지 본다.

use std::fs::File;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};
use sumun::core::pipe_server::{serve, Server};
use sumun::core::route::Owner;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_OUTBOUND};
use windows_sys::Win32::System::Pipes::{CreateNamedPipeW, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const SQOS_PRESENT: u32 = 0x0010_0000;
const ANON: u32 = 0;
const IDENT: u32 = 1 << 16;
const IMPER: u32 = 2 << 16;

static SEQ: AtomicU32 = AtomicU32::new(0);
fn pipe_name(tag: &str) -> String {
    format!(r"\\.\pipe\sumun-net9r-test-{}-{}-{tag}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst))
}

fn own_sid() -> String {
    unsafe {
        let mut t: HANDLE = std::ptr::null_mut();
        assert!(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut t) != 0);
        let mut buf = vec![0u8; 512];
        let mut n = 0u32;
        assert!(GetTokenInformation(t, TokenUser, buf.as_mut_ptr() as *mut std::ffi::c_void, buf.len() as u32, &mut n) != 0);
        CloseHandle(t);
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut p: *mut u16 = std::ptr::null_mut();
        assert!(ConvertSidToStringSidW(tu.User.Sid, &mut p) != 0);
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
        LocalFree(p as *mut std::ffi::c_void);
        s
    }
}

struct TestSource(Arc<Mutex<Vec<Publisher>>>);
impl Source for TestSource {
    fn start(&mut self, out: Publisher) {
        self.0.lock().unwrap().push(out);
    }
    fn stop(&mut self) {}
}
fn rig(name: &str, limits: HubLimits) -> (Server, Arc<Mutex<Vec<Publisher>>>) {
    let log = Arc::new(Mutex::new(Vec::new()));
    let hub = Hub::new(Box::new(TestSource(log.clone())), limits);
    let s = serve(name, hub, Duration::from_millis(200));
    assert!(s.is_ok(), "서버 시작: {:?}", s.as_ref().err());
    (s.unwrap(), log)
}
fn quick() -> HubLimits {
    HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() }
}

fn try_open(name: &str, sqos: Option<u32>) -> std::io::Result<File> {
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    if let Some(q) = sqos {
        o.security_qos_flags(SQOS_PRESENT | q);
    }
    o.open(name)
}
fn open(name: &str, sqos: Option<u32>) -> File {
    let t = Instant::now();
    loop {
        match try_open(name, sqos) {
            Ok(f) => return f,
            Err(e) => {
                assert!(t.elapsed() < Duration::from_secs(30), "assertion failed: 연결 {e}");
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}
fn first_line(f: &mut File) -> Option<String> {
    let mut acc = Vec::new();
    let mut b = [0u8; 256];
    loop {
        match f.read(&mut b) {
            Ok(0) | Err(_) => return None,
            Ok(n) => {
                acc.extend_from_slice(&b[..n]);
                if let Some(i) = acc.iter().position(|&c| c == b'\n') {
                    return Some(String::from_utf8_lossy(&acc[..i]).to_string());
                }
            }
        }
    }
}
fn hello(name: &str, sqos: Option<u32>, what: &str) -> File {
    let mut f = open(name, sqos);
    assert_eq!(first_line(&mut f).as_deref(), Some(HELLO), "{what}: 판 줄");
    f
}

#[derive(Default)]
struct Got {
    lines: Vec<String>,
    closed: bool,
}
fn reader(f: File) -> Arc<Mutex<Got>> {
    let got = Arc::new(Mutex::new(Got::default()));
    let g = got.clone();
    std::thread::spawn(move || {
        let mut f = f;
        let mut b = [0u8; 4096];
        let mut acc = Vec::new();
        loop {
            match f.read(&mut b) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    acc.extend_from_slice(&b[..n]);
                    while let Some(i) = acc.iter().position(|&c| c == b'\n') {
                        let l = String::from_utf8_lossy(&acc[..i]).to_string();
                        acc.drain(..=i);
                        if l != HEARTBEAT {
                            g.lock().unwrap().lines.push(l);
                        }
                    }
                }
            }
        }
        g.lock().unwrap().closed = true;
    });
    got
}
fn wait_for(what: &str, ms: u64, mut f: impl FnMut() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_millis(ms), "assertion failed: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}
fn create_first(name: &str) -> Result<HANDLE, u32> {
    let w: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
    let h = unsafe {
        CreateNamedPipeW(w.as_ptr(), PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_TYPE_BYTE | PIPE_WAIT, PIPE_UNLIMITED_INSTANCES, 4096, 0, 0, std::ptr::null())
    };
    if h == INVALID_HANDLE_VALUE { Err(unsafe { GetLastError() }) } else { Ok(h) }
}

#[test]
fn r1_unread_unknown_slots_do_not_block_identified() {
    let name = pipe_name("r1");
    let (_srv, _log) = rig(&name, quick());
    // 판 줄만 읽고 더는 읽지 않는 신원 모름 8자리(AF2 ④)
    let _held: Vec<File> = (0..8).map(|i| hello(&name, if i % 2 == 0 { None } else { Some(ANON) }, &format!("신원 모름 {i}"))).collect();
    std::thread::sleep(Duration::from_millis(500));
    hello(&name, Some(IDENT), "읽지 않는 신원 모름이 자리를 다 써도 식별 연결은 붙음");
}

#[test]
fn r2_reconnect_right_after_leaving_gets_the_freed_slot() {
    let name = pipe_name("r2");
    let (_srv, _log) = rig(&name, HubLimits { max_per_account: 2, heartbeat: Duration::from_secs(5), ..HubLimits::default() });
    let live = reader(hello(&name, Some(IDENT), "살아 있는 식별"));
    let x = hello(&name, Some(IDENT), "곧 떠날 식별 X");
    drop(x);
    let y = hello(&name, Some(IDENT), "X가 떠난 곧바로 연 Y — 떠난 자리를 알아채 붙음(AF10)");
    // 긍정 전제: 살아 있는 2자리면 셋째는 판 줄 없이 끊김(기다림이 상한을 무시하지 않음)
    let mut z = open(&name, Some(IDENT));
    assert_eq!(first_line(&mut z), None, "살아 있는 2자리 뒤 셋째는 끊김");
    assert!(!live.lock().unwrap().closed);
    drop(y);
}

#[test]
fn r3_caps_hold_under_concurrent_mixed_opens() {
    let name = pipe_name("r3");
    let (_srv, _log) = rig(&name, quick());
    for round in 0..3 {
        let mut ts = Vec::new();
        for i in 0..64 {
            let n = name.clone();
            ts.push(std::thread::spawn(move || {
                let ident = i % 2 == 0;
                let mut f = open(&n, if ident { Some(IDENT) } else if i % 4 == 1 { None } else { Some(ANON) });
                let ok = first_line(&mut f).as_deref() == Some(HELLO);
                (ident, ok, f)
            }));
        }
        let got: Vec<(bool, bool, File)> = ts.into_iter().map(|t| t.join().unwrap()).collect();
        let ident = got.iter().filter(|g| g.0 && g.1).count();
        let unknown = got.iter().filter(|g| !g.0 && g.1).count();
        assert!(ident >= 1 && unknown >= 1, "긍정 전제({round}회): 두 풀 모두 붙음 — 식별 {ident}, 신원 모름 {unknown}");
        assert!(ident <= 4, "({round}회) 계정마다 4 이하(AF11): {ident}");
        assert!(unknown <= 8, "({round}회) 신원 모름 8 이하(AF11): {unknown}");
        drop(got);
        std::thread::sleep(Duration::from_millis(1000));
    }
}

#[test]
fn r4_name_is_never_free_during_cap_flood() {
    let name = pipe_name("r4");
    let (srv, _log) = rig(&name, HubLimits { max_clients: 1, max_per_account: 1, ..quick() });
    let _a = hello(&name, Some(IDENT), "식별 1");
    let _b = hello(&name, None, "신원 모름 1");
    let stop = Arc::new(AtomicBool::new(false));
    let mut ts = Vec::new();
    for k in 0..4 {
        let (n, s) = (name.clone(), stop.clone());
        ts.push(std::thread::spawn(move || {
            while !s.load(Ordering::SeqCst) {
                if let Ok(mut f) = try_open(&n, if k % 2 == 0 { Some(IDENT) } else { Some(ANON) }) {
                    let _ = first_line(&mut f);
                }
            }
        }));
    }
    let t = Instant::now();
    let mut tries = 0;
    while t.elapsed() < Duration::from_secs(5) {
        tries += 1;
        if let Ok(h) = create_first(&name) {
            unsafe { CloseHandle(h) };
            panic!("assertion failed: 폭주 중 첫 인스턴스 만들기가 성공함(이름 풀림 — AF12)");
        }
        std::thread::sleep(Duration::from_millis(2));
    }
    stop.store(true, Ordering::SeqCst);
    for t in ts {
        t.join().unwrap();
    }
    assert!(tries > 100, "만들기 시도 수: {tries}");
    srv.stop();
    let mut ok = false;
    wait_for("긍정 전제: 멈춘 뒤에는 첫 인스턴스 만들기 성공", 3000, || {
        if let Ok(h) = create_first(&name) {
            unsafe { CloseHandle(h) };
            ok = true;
        }
        ok
    });
}

#[test]
fn r5_identity_split_survives_mixed_flood() {
    let name = pipe_name("r5");
    let (_srv, log) = rig(&name, quick());
    let mut ts = Vec::new();
    for k in 0..4 {
        let n = name.clone();
        ts.push(std::thread::spawn(move || {
            for i in 0..50 {
                match (i + k) % 5 {
                    0 => drop(open(&n, None)),
                    1 => drop(first_line(&mut open(&n, Some(ANON)))),
                    2 => drop(first_line(&mut open(&n, Some(IDENT)))),
                    3 => drop(first_line(&mut open(&n, Some(IMPER)))),
                    _ => drop(first_line(&mut open(&n, None))),
                }
            }
        }));
    }
    for t in ts {
        t.join().unwrap();
    }
    let ident = reader(open(&name, Some(IDENT)));
    let unknown = reader(open(&name, Some(ANON)));
    for (g, w) in [(&ident, "식별"), (&unknown, "익명")] {
        wait_for(&format!("{w} 판 줄"), 3000, || g.lock().unwrap().lines.first().map(String::as_str) == Some(HELLO));
    }
    let p = log.lock().unwrap().last().cloned().expect("원천 시작");
    assert!(p.publish_to("mine", &Owner::Account(own_sid())));
    assert!(p.publish("plain"));
    for (g, w) in [(&ident, "식별"), (&unknown, "익명")] {
        wait_for(&format!("{w}: 계정 없는 줄(긍정 전제)"), 3000, || g.lock().unwrap().lines.iter().any(|l| l == "plain"));
    }
    assert_eq!(ident.lock().unwrap().lines, vec![HELLO.to_string(), "mine".into(), "plain".into()], "식별은 자기 계정 줄을 받음(AF13)");
    assert_eq!(unknown.lock().unwrap().lines, vec![HELLO.to_string(), "plain".into()], "신원 모름은 계정 줄 0(AF13)");
}

#[test]
fn r6_stop_returns_quickly_during_identified_cap_flood() {
    let name = pipe_name("r6");
    let (srv, _log) = rig(&name, HubLimits { max_per_account: 1, ..quick() });
    let _held = hello(&name, Some(IDENT), "긍정 전제: 멈춤 전에는 판 줄");
    let stop = Arc::new(AtomicBool::new(false));
    let mut ts = Vec::new();
    for _ in 0..4 {
        let (n, s) = (name.clone(), stop.clone());
        ts.push(std::thread::spawn(move || {
            while !s.load(Ordering::SeqCst) {
                if let Ok(mut f) = try_open(&n, Some(IDENT)) {
                    let _ = first_line(&mut f);
                }
            }
        }));
    }
    std::thread::sleep(Duration::from_millis(1000));
    let t = Instant::now();
    srv.stop();
    let took = t.elapsed();
    stop.store(true, Ordering::SeqCst);
    for t in ts {
        t.join().unwrap();
    }
    assert!(took < Duration::from_secs(2), "폭주·기다림 중에도 stop이 2초 안에 돌아옴(AF19): {took:?}");
    let e = try_open(&name, Some(IDENT)).err().and_then(|e| e.raw_os_error());
    assert_eq!(e, Some(2), "멈춘 뒤에는 이름 없음(오류 2)");
}
