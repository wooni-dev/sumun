// [NET-3b] 회귀(O9 — 구현 전에도 통과해야 정상): 섞인 연결(SQOS 없음·익명·식별·흉내, 연결 직후 닫기) 뒤에도 파이프 서버가 응답한다.
// 사례 docs/ai/net3b-cases.md B24 — 신원 확인(흉내 내기) 뒤 되돌리기가 빠지면 다음 인스턴스·연결이 망가진다. 신원 확인이 들어온 뒤에도 그대로여야 한다.
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HELLO};
use sumun::core::pipe_server::{serve, ServerState};

const SQOS_PRESENT: u32 = 0x0010_0000;
static SEQ: AtomicU32 = AtomicU32::new(0);

struct Quiet;
impl Source for Quiet {
    fn start(&mut self, _out: Publisher) {}
    fn stop(&mut self) {}
}

#[test]
fn k1_mixed_connections_then_identified_still_served() {
    let name = format!(r"\\.\pipe\sumun-net3b-keep-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst));
    let hub = Hub::new(Box::new(Quiet), HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() });
    let srv = serve(&name, hub, Duration::from_millis(200));
    assert!(srv.is_ok(), "서버 시작");
    let srv = srv.unwrap();
    // SQOS 없음, 익명(0), 식별(1<<16), 흉내(2<<16)
    let kinds = [None, Some(0u32), Some(1 << 16), Some(2 << 16)];
    for i in 0..120 {
        let mut o = std::fs::OpenOptions::new();
        o.read(true);
        if let Some(q) = kinds[i % 4] {
            o.security_qos_flags(SQOS_PRESENT | q);
        }
        let t = Instant::now();
        loop {
            match o.open(&name) {
                Ok(f) => {
                    drop(f); // 연결 직후 닫기
                    break;
                }
                Err(e) => {
                    assert!(t.elapsed() < Duration::from_secs(5), "{i}번째 연결: {e}");
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
        }
    }
    // 식별 수준으로 연 클라이언트가 판 줄을 받음
    let t = Instant::now();
    let mut f = loop {
        let mut o = std::fs::OpenOptions::new();
        o.read(true).security_qos_flags(SQOS_PRESENT | (1 << 16));
        match o.open(&name) {
            Ok(f) => break f,
            Err(e) => {
                assert!(t.elapsed() < Duration::from_secs(5), "마지막 연결: {e}");
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    };
    let mut got = Vec::new();
    let mut buf = [0u8; 256];
    while !got.contains(&b'\n') {
        let n = f.read(&mut buf).unwrap_or(0);
        assert!(n > 0, "판 줄 전에 끊김");
        got.extend_from_slice(&buf[..n]);
    }
    let first = String::from_utf8_lossy(&got).lines().next().unwrap_or("").to_string();
    assert_eq!(first, HELLO, "섞인 연결 120번 뒤 판 줄");
    assert_eq!(srv.state(), ServerState::Serving);
}
