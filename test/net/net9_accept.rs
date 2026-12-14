// [NET-9] 받아들이기 고리 — 신원 모름 연결 폭주가 정상 연결을 늦추지 않게(사례 docs/ai/net9-cases.md AF1~AF4·AF8·AF9, 결정 D-AF2 (나)·D-W1·D-AF4 (나)).
// 시간 대신 결정적 지표(Server::stats — 고리가 잠든 횟수·판 줄 없이 끊은 수·기다림 스레드 수, 받은 심장 박동 수)를 주 검사로(D-AF5, O43).
// 클라이언트는 이 프로세스(같은 사용자): SQOS 없음·익명 = 신원 모름, 식별 = 이 계정. "없다" 단언 앞에 긍정 전제(O30).
// 구현 전에도 통과해야 하는 사례(AF2④·AF10·AF11·AF12·AF13·AF19)는 회귀 파일 net9_accept_regress.rs(O9).

use std::fs::File;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};
use sumun::core::pipe_server::{serve, Server};

const SQOS_PRESENT: u32 = 0x0010_0000;
const ANON: u32 = 0;
const IDENT: u32 = 1 << 16;

static SEQ: AtomicU32 = AtomicU32::new(0);
fn pipe_name(tag: &str) -> String {
    format!(r"\\.\pipe\sumun-net9-test-{}-{}-{tag}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst))
}

struct TestSource(Arc<Mutex<Vec<Publisher>>>);
impl Source for TestSource {
    fn start(&mut self, out: Publisher) {
        self.0.lock().unwrap().push(out);
    }
    fn stop(&mut self) {}
}
fn rig(name: &str, limits: HubLimits) -> Server {
    let hub = Hub::new(Box::new(TestSource(Arc::new(Mutex::new(Vec::new())))), limits);
    let s = serve(name, hub, Duration::from_millis(200));
    assert!(s.is_ok(), "서버 시작: {:?}", s.as_ref().err());
    s.unwrap()
}
fn quick() -> HubLimits {
    HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() }
}

// sqos: None = SQOS 없이. 바쁨(231)·아직 없음이면 30초까지 다시 시도
fn open(name: &str, sqos: Option<u32>) -> File {
    let t = Instant::now();
    loop {
        let mut o = std::fs::OpenOptions::new();
        o.read(true);
        if let Some(q) = sqos {
            o.security_qos_flags(SQOS_PRESENT | q);
        }
        match o.open(name) {
            Ok(f) => return f,
            Err(e) => {
                assert!(t.elapsed() < Duration::from_secs(30), "assertion failed: 연결 {e}");
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}
// 첫 줄(판 줄이면 Some). 판 줄 없이 끊기면 None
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
fn refused(name: &str, sqos: Option<u32>, what: &str) {
    let mut f = open(name, sqos);
    assert_eq!(first_line(&mut f), None, "{what}: 판 줄 없이 끊김");
}

// 읽기 스레드: 줄·심장 박동 수를 센다
#[derive(Default)]
struct Got {
    lines: Vec<String>,
    beats: usize,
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
                        let mut g = g.lock().unwrap();
                        if l == HEARTBEAT {
                            g.beats += 1;
                        } else {
                            g.lines.push(l);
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

#[test]
fn a1_unknown_at_cap_is_closed_without_sleeping_the_accept_loop() {
    let name = pipe_name("a1");
    let srv = rig(&name, quick());
    let mut held = Vec::new();
    for i in 0..8 {
        held.push(hello(&name, if i < 4 { None } else { Some(ANON) }, &format!("신원 모름 {i}")));
    }
    for i in 0..40 {
        match i % 3 {
            0 => refused(&name, None, &format!("상한 SQOS 없음 {i}")),
            1 => refused(&name, Some(ANON), &format!("상한 익명 {i}")),
            _ => drop(open(&name, None)),
        }
    }
    let st = srv.stats();
    assert!(st.closed_full >= 26, "assertion failed: 긍정 전제: 상한으로 판 줄 없이 끊은 수가 셈됨(SQOS 없음·익명 27번): {st:?}");
    assert_eq!(st.loop_sleeps, 0, "신원 모름 상한에서 받아들이기 고리가 잠들지 않음(AF1·AF2 — D-AF2 (나)): {st:?}");
    hello(&name, Some(IDENT), "폭주 뒤 식별 연결");
}

#[test]
fn a3_identified_at_account_cap_waits_off_the_loop_one_per_account() {
    let name = pipe_name("a3");
    let srv = rig(&name, HubLimits { max_per_account: 2, ..quick() });
    let _held = [hello(&name, Some(IDENT), "식별 1"), hello(&name, Some(IDENT), "식별 2")];
    let n2 = name.clone();
    let victim = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        let mut f = open(&n2, None);
        first_line(&mut f)
    });
    for i in 0..20 {
        refused(&name, Some(IDENT), &format!("계정 상한 식별 {i}"));
    }
    assert_eq!(victim.join().unwrap().as_deref(), Some(HELLO), "폭주 중 다른 풀(신원 모름) 연결은 판 줄");
    wait_for("기다림 스레드 끝", 3000, || srv.stats().waiters_now == 0);
    let st = srv.stats();
    assert!(st.waiters_started >= 1, "assertion failed: 긍정 전제: 떠난 자리를 기다리는 스레드가 시작됨(D-W1): {st:?}");
    assert!(st.waiters_max <= 1, "assertion failed: 계정마다 기다림 1개(AF4 — 고리 밖): {st:?}");
    assert_eq!(st.loop_sleeps, 0, "식별 상한에서도 받아들이기 고리가 잠들지 않음(AF4): {st:?}");
}

#[test]
fn a5_waiters_are_bounded_under_concurrent_identified_flood() {
    let name = pipe_name("a5");
    let srv = rig(&name, HubLimits { max_per_account: 1, ..quick() });
    let _held = hello(&name, Some(IDENT), "식별 1");
    let peak = Arc::new(Mutex::new(0usize));
    let mut ts = Vec::new();
    for _ in 0..16 {
        let n = name.clone();
        ts.push(std::thread::spawn(move || {
            for _ in 0..3 {
                let mut f = open(&n, Some(IDENT));
                let _ = first_line(&mut f);
            }
        }));
    }
    let srv = Arc::new(srv);
    let (s2, p2) = (srv.clone(), peak.clone());
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let d2 = done.clone();
    let sampler = std::thread::spawn(move || {
        while !d2.load(Ordering::SeqCst) {
            let w = s2.stats().waiters_now;
            let mut p = p2.lock().unwrap();
            *p = (*p).max(w);
            drop(p);
            std::thread::sleep(Duration::from_millis(5));
        }
    });
    for t in ts {
        t.join().unwrap();
    }
    done.store(true, Ordering::SeqCst);
    sampler.join().unwrap();
    wait_for("폭주 뒤 기다림 스레드 0", 2000, || srv.stats().waiters_now == 0);
    let st = srv.stats();
    assert!(st.waiters_started >= 1, "assertion failed: 긍정 전제: 기다림 스레드가 시작됨: {st:?}");
    assert!(st.waiters_max <= 4, "assertion failed: 기다림 스레드 모두 4개 이하(AF8): {st:?}");
    assert!(st.waiters_max <= 1, "assertion failed: 계정 하나면 1개 이하: {st:?}");
    let peak = *peak.lock().unwrap();
    assert!(peak <= 1, "assertion failed: 표본으로 본 최대도 1 이하: {peak}");
}

#[test]
fn a6_unknown_at_cap_does_not_wake_identified_clients() {
    let name = pipe_name("a6");
    let srv = rig(&name, HubLimits { max_per_account: 1, heartbeat: Duration::from_secs(30), ..HubLimits::default() });
    let r = reader(open(&name, Some(IDENT)));
    wait_for("읽기 클라이언트 판 줄", 3000, || r.lock().unwrap().lines.first().map(String::as_str) == Some(HELLO));
    let mut held = Vec::new();
    for i in 0..8 {
        held.push(hello(&name, Some(ANON), &format!("신원 모름 {i}")));
    }
    for i in 0..30 {
        refused(&name, if i % 2 == 0 { None } else { Some(ANON) }, &format!("상한 신원 모름 {i}"));
    }
    std::thread::sleep(Duration::from_millis(300));
    let beats = r.lock().unwrap().beats;
    assert_eq!(beats, 0, "신원 모름 상한이 식별 클라이언트에 심장 박동을 일으키지 않음(AF9 — D-AF4 (나))");
    // 긍정 전제: 같은 계정 상한이면 그 계정 클라이언트를 깨움(떠난 자리 확인)
    refused(&name, Some(IDENT), "같은 계정 상한 식별");
    wait_for("같은 계정 상한이면 읽기 클라이언트가 심장 박동을 받음", 2000, || r.lock().unwrap().beats >= 1);
    let closed = r.lock().unwrap().closed;
    assert!(!closed, "assertion failed: 읽기 클라이언트는 그대로");
    drop(srv);
}

#[test]
fn a7_nudge_account_wakes_only_that_account() {
    let hub = Hub::new(Box::new(TestSource(Arc::new(Mutex::new(Vec::new())))), HubLimits { heartbeat: Duration::from_secs(30), ..HubLimits::default() });
    let a = hub.attach_account("S-1-5-21-1-2-3-1001").expect("A");
    let b1 = hub.attach_account("S-1-5-21-1-2-3-1002").expect("B1");
    let b2 = hub.attach_account("S-1-5-21-1-2-3-1002").expect("B2");
    let mut rx = Vec::new();
    for (c, w) in [(a, "A"), (b1, "B1"), (b2, "B2")] {
        let first = c.next().map(|v| String::from_utf8_lossy(&v).to_string());
        assert_eq!(first.as_deref().map(str::trim_end), Some(HELLO), "{w}: 판 줄 먼저");
        let (tx, r) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(c.next().map(|v| String::from_utf8_lossy(&v).to_string()));
        });
        rx.push((r, w));
    }
    hub.nudge_account("S-1-5-21-1-2-3-1002");
    for (r, w) in &rx[1..] {
        let got = r.recv_timeout(Duration::from_millis(300));
        assert!(matches!(&got, Ok(Some(s)) if s.trim_end() == HEARTBEAT), "assertion failed: {w}: 그 계정은 바로 심장 박동: {got:?}");
    }
    let got = rx[0].0.recv_timeout(Duration::from_millis(300));
    assert!(got.is_err(), "assertion failed: A: 다른 계정 nudge로 깨지 않음: {got:?}");
    hub.close_all();
}
