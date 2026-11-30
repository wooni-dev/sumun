// [NET-3b] 실제 파이프에서 앱 신원 확인과 계정별 전달(결정 D-B9 (가)·D-B11 (나)·D-M5 (나), 사례 docs/ai/net3b-cases.md B1·B23·B24, net3-cases M6·M7).
// 신원은 연결의 토큰(SQOS 식별 수준으로 연 클라이언트)으로만 안다 — 앱 PID·세션 번호로 찾지 않는다.
// 클라이언트는 이 프로세스(같은 사용자): SQOS 없음(1368 — 신원 모름)·익명(1347 — 신원 모름)·식별·흉내 수준. "없다" 단언 앞에 긍정 전제(O30).
// 구현 전에도 통과해야 하는 B24(섞인 연결 뒤에도 응답)는 회귀 파일 net3b_pipe_keep.rs(O9).
use std::ffi::c_void;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};
use sumun::core::pipe_server::{pipe_sddl, serve, Server};
use sumun::core::route::Owner;
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const SQOS_PRESENT: u32 = 0x0010_0000;
const SQOS_ANONYMOUS: u32 = 0;
const SQOS_IDENTIFICATION: u32 = 1 << 16;
const SQOS_IMPERSONATION: u32 = 2 << 16;
const OTHER: &str = "S-1-5-21-1000000001-1000000002-1000000003-1002";

static SEQ: AtomicU32 = AtomicU32::new(0);
fn pipe_name(tag: &str) -> String {
    format!(r"\\.\pipe\sumun-net3b-test-{}-{}-{tag}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst))
}

fn own_sid() -> String {
    unsafe {
        let mut t: HANDLE = std::ptr::null_mut();
        assert!(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut t) != 0);
        let mut buf = vec![0u8; 512];
        let mut n = 0u32;
        assert!(GetTokenInformation(t, TokenUser, buf.as_mut_ptr() as *mut c_void, buf.len() as u32, &mut n) != 0);
        CloseHandle(t);
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut p: *mut u16 = std::ptr::null_mut();
        assert!(ConvertSidToStringSidW(tu.User.Sid, &mut p) != 0);
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
        LocalFree(p as *mut c_void);
        s
    }
}

#[derive(Default)]
struct Log {
    publishers: Vec<Publisher>,
}
struct TestSource(Arc<Mutex<Log>>);
impl Source for TestSource {
    fn start(&mut self, out: Publisher) {
        self.0.lock().unwrap().publishers.push(out);
    }
    fn stop(&mut self) {}
}
fn rig(name: &str, limits: HubLimits) -> (Server, Arc<Mutex<Log>>) {
    let log = Arc::new(Mutex::new(Log::default()));
    let hub = Hub::new(Box::new(TestSource(log.clone())), limits);
    let s = serve(name, hub, Duration::from_millis(200));
    assert!(s.is_ok(), "서버 시작: {:?}", s.as_ref().err());
    (s.unwrap(), log)
}
fn quick() -> HubLimits {
    HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() }
}
fn publisher(log: &Arc<Mutex<Log>>) -> Publisher {
    let t = Instant::now();
    loop {
        if let Some(p) = log.lock().unwrap().publishers.last().cloned() {
            return p;
        }
        assert!(t.elapsed() < Duration::from_secs(3), "원천 시작(Publisher)");
        std::thread::sleep(Duration::from_millis(20));
    }
}

// 읽기 스레드가 줄을 모은다(심장 박동 뺌). closed = 끝(EOF·오류)
#[derive(Default)]
struct Got {
    lines: Vec<String>,
    closed: bool,
}
// sqos: None = SQOS 없이(보통 열기)
fn connect(name: &str, sqos: Option<u32>) -> Arc<Mutex<Got>> {
    let t = Instant::now();
    let f = loop {
        let mut o = std::fs::OpenOptions::new();
        o.read(true);
        if let Some(q) = sqos {
            o.security_qos_flags(SQOS_PRESENT | q);
        }
        match o.open(name) {
            Ok(f) => break f,
            Err(e) => {
                assert!(t.elapsed() < Duration::from_secs(5), "연결: {e}");
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    };
    let got = Arc::new(Mutex::new(Got::default()));
    let g = got.clone();
    std::thread::spawn(move || {
        let mut f = f;
        let mut buf = [0u8; 4096];
        let mut acc = Vec::new();
        loop {
            match f.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    acc.extend_from_slice(&buf[..n]);
                    while let Some(i) = acc.iter().position(|&b| b == b'\n') {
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
fn wait_for(got: &Arc<Mutex<Got>>, what: &str, ms: u64, f: impl Fn(&Got) -> bool) {
    let t = Instant::now();
    while !f(&got.lock().unwrap()) {
        assert!(t.elapsed() < Duration::from_millis(ms), "{what}: {:?}", got.lock().unwrap().lines);
        std::thread::sleep(Duration::from_millis(20));
    }
}
fn hello(g: &Arc<Mutex<Got>>, what: &str) {
    wait_for(g, what, 3000, |g| g.lines.first().map(String::as_str) == Some(HELLO));
}

#[test]
fn s1_identified_client_gets_own_and_system_lines_only() {
    let name = pipe_name("s1");
    let (_srv, log) = rig(&name, quick());
    let me = own_sid();
    let ident = connect(&name, Some(SQOS_IDENTIFICATION));
    let imper = connect(&name, Some(SQOS_IMPERSONATION));
    let plain = connect(&name, None);
    let anon = connect(&name, Some(SQOS_ANONYMOUS));
    for (g, w) in [(&ident, "식별"), (&imper, "흉내"), (&plain, "SQOS 없음"), (&anon, "익명")] {
        hello(g, w);
    }
    let p = publisher(&log);
    assert!(p.publish_to("mine", &Owner::Account(me.clone())));
    assert!(p.publish_to("other", &Owner::Account(OTHER.into())));
    assert!(p.publish_to("sys", &Owner::System));
    assert!(p.publish("plain"));
    for (g, w) in [(&ident, "식별"), (&imper, "흉내"), (&plain, "SQOS 없음"), (&anon, "익명")] {
        wait_for(g, &format!("{w}: 계정 없는 줄까지"), 3000, |g| g.lines.iter().any(|l| l == "plain"));
    }
    let want_id = vec![HELLO.to_string(), "mine".into(), "sys".into(), "plain".into()];
    assert_eq!(ident.lock().unwrap().lines, want_id, "식별 클라이언트: 자기 계정·시스템 줄(다른 계정 줄 0)");
    assert_eq!(imper.lock().unwrap().lines, want_id, "흉내 수준 클라이언트도 같음");
    let want_unknown = vec![HELLO.to_string(), "plain".into()];
    assert_eq!(plain.lock().unwrap().lines, want_unknown, "SQOS 없는 클라이언트: 계정 줄 0(B1 — D-B9)");
    assert_eq!(anon.lock().unwrap().lines, want_unknown, "익명 클라이언트: 계정 줄 0(B1)");
}

#[test]
fn s2_unknown_connections_do_not_block_identified_and_per_account_cap() {
    let name = pipe_name("s2");
    let (_srv, _log) = rig(&name, HubLimits { max_clients: 2, max_per_account: 2, ..quick() });
    let u1 = connect(&name, None);
    let u2 = connect(&name, Some(SQOS_ANONYMOUS));
    hello(&u1, "신원 모름 1");
    hello(&u2, "신원 모름 2");
    let i1 = connect(&name, Some(SQOS_IDENTIFICATION));
    hello(&i1, "신원 모르는 연결이 자리를 다 써도 식별 앱은 붙음(B23 ⓒ)");
    let i2 = connect(&name, Some(SQOS_IDENTIFICATION));
    hello(&i2, "같은 계정 둘째");
    let i3 = connect(&name, Some(SQOS_IDENTIFICATION));
    wait_for(&i3, "같은 계정 셋째는 판 줄 없이 끊김(B23 ⓓ)", 5000, |g| g.closed);
    assert!(i3.lock().unwrap().lines.is_empty(), "셋째가 받은 줄 0");
    let u3 = connect(&name, None);
    wait_for(&u3, "신원 모름 셋째는 끊김", 5000, |g| g.closed);
    assert!(u3.lock().unwrap().lines.is_empty());
    assert!(!i1.lock().unwrap().closed && !i2.lock().unwrap().closed, "먼저 붙은 것들은 그대로");
}

#[test]
fn s4_only_interactive_users_may_read() {
    let sddl = pipe_sddl();
    assert!(sddl.is_ok(), "SDDL: {sddl:?}");
    let sddl = sddl.unwrap();
    assert!(sddl.contains("(A;;0x120189;;;IU)"), "대화형 사용자 읽기(D-B11): {sddl}");
    assert!(!sddl.contains(";AU)"), "인증된 사용자(서비스 계정 포함) ACE 0: {sddl}");
    // 긍정 전제: 이 대화형 사용자는 연다
    let name = pipe_name("s4");
    let (_srv, _log) = rig(&name, quick());
    hello(&connect(&name, None), "대화형 사용자 열기");
}
