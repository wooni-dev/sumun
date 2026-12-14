// [NET-9] O26 결함 재현 — 같은 계정 연결이 몰려 기다림 스레드가 자꾸 새로 생겨도, 그 계정 클라이언트를 깨우는(nudge) 간격은 지켜야 한다
// (docs/ai/net9-cases.md AF9 "폭주 중 붙은 정상 클라이언트가 받은 심장 박동 수가 정한 상한 이하", E897 불일치 — progress.md "[NET-9] 실측 기록").
// 결정적 지표: 받은 심장 박동 수 ≤ 같은 실행에서 잰 경과 시간 ÷ 250ms + 2(O43 — 절대 시간이 아니라 같은 실행의 경과 대비).

use std::fs::File;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};
use sumun::core::pipe_server::serve;

const SQOS_PRESENT: u32 = 0x0010_0000;
const IDENT: u32 = 1 << 16;

static SEQ: AtomicU32 = AtomicU32::new(0);
fn pipe_name(tag: &str) -> String {
    format!(r"\\.\pipe\sumun-net9n-test-{}-{}-{tag}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst))
}

struct TestSource;
impl Source for TestSource {
    fn start(&mut self, _out: Publisher) {}
    fn stop(&mut self) {}
}

fn open(name: &str) -> File {
    let t = Instant::now();
    loop {
        let mut o = std::fs::OpenOptions::new();
        o.read(true).security_qos_flags(SQOS_PRESENT | IDENT);
        match o.open(name) {
            Ok(f) => return f,
            Err(e) => {
                assert!(t.elapsed() < Duration::from_secs(30), "assertion failed: 연결 {e}");
                std::thread::sleep(Duration::from_millis(5));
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

#[test]
fn n1_same_account_churn_keeps_nudge_gap_across_waiters() {
    let name = pipe_name("n1");
    let hub = Hub::new(Box::new(TestSource), HubLimits { max_per_account: 2, heartbeat: Duration::from_secs(30), ..HubLimits::default() });
    let srv = serve(&name, hub, Duration::from_millis(200));
    assert!(srv.is_ok(), "assertion failed: 서버 시작: {:?}", srv.as_ref().err());
    let _srv = srv.unwrap();
    // 읽기 클라이언트(같은 계정): 심장 박동 수를 센다
    let beats = Arc::new(Mutex::new((0usize, false)));
    let mut rf = open(&name);
    assert_eq!(first_line(&mut rf).as_deref(), Some(HELLO), "읽기 클라이언트 판 줄");
    let b2 = beats.clone();
    std::thread::spawn(move || {
        let mut f = rf;
        let mut b = [0u8; 4096];
        let mut acc = Vec::new();
        loop {
            match f.read(&mut b) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    acc.extend_from_slice(&b[..n]);
                    while let Some(i) = acc.iter().position(|&c| c == b'\n') {
                        if &acc[..i] == HEARTBEAT.as_bytes() {
                            b2.lock().unwrap().0 += 1;
                        }
                        acc.drain(..=i);
                    }
                }
            }
        }
        b2.lock().unwrap().1 = true;
    });
    // 같은 계정 연결을 붙였다 바로 떠나기 200번 — 떠난 줄 모르는 자리가 상한(2)을 채워 기다림 스레드가 거듭 생긴다
    let t = Instant::now();
    for _ in 0..200 {
        let mut f = open(&name);
        let _ = first_line(&mut f);
    }
    let elapsed = t.elapsed();
    std::thread::sleep(Duration::from_millis(300));
    let (n, closed) = *beats.lock().unwrap();
    let bound = (elapsed.as_millis() as usize + 300) / 250 + 2;
    assert!(n >= 1, "assertion failed: 긍정 전제: 같은 계정 상한이면 그 계정 클라이언트를 깨움(심장 박동 ≥ 1): {n}");
    assert!(n <= bound, "assertion failed: 같은 계정 깨우기는 250ms에 한 번 이하(AF9) — 받은 심장 박동 {n}, 경과 {elapsed:?}, 상한 {bound}");
    assert!(!closed, "assertion failed: 읽기 클라이언트는 그대로");
}
