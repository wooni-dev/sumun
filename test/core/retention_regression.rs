// [CORE-5d] 회귀: 역압(core5-cases.md V15, 결정 S4) — 연결마다 고정 버퍼로 막고 읽기 때문에 지금도 통과해야 정상(red 대상 아님, O9)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use sumun::core::flow::FlowLog;
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_with, Limits};
use sumun::core::retention::Budget;

const MIB: usize = 1024 * 1024;

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0)
}

fn pick(i: u32) -> u16 {
    20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16
}

fn proxy(log: Arc<FlowLog>) -> u16 {
    let limits = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(10) };
    for i in 0..200u32 {
        if let Ok(b) = bind_both(pick(i)) {
            let port = b.v4.local_addr().map(|a| a.port()).unwrap_or(0);
            serve_with(b, log, limits);
            return port;
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn listener() -> TcpListener {
    (0..200u32).find_map(|i| TcpListener::bind(("127.0.0.1", pick(i + 1000))).ok()).unwrap_or_else(|| panic!("목적지 포트"))
}

fn read_head(k: &mut TcpStream) -> Vec<u8> {
    let mut buf = Vec::new();
    let mut b = [0u8; 4096];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
        match k.read(&mut b) {
            Ok(n) if n > 0 => buf.extend_from_slice(&b[..n]),
            _ => break,
        }
    }
    buf
}

// V15: 클라이언트가 응답을 읽지 않는 동안 목적지가 보낼 수 있는 양은 소켓 버퍼만큼 — 프록시가 쌓아 두지 않는다
#[test]
fn v15_backpressure_when_client_does_not_read() {
    let log = Arc::new(FlowLog::with_budget(Budget { max_rows: 10_000, max_bytes: 256 * MIB }));
    let port = proxy(log.clone());
    let l = listener();
    let d = l.local_addr().map(|a| a.port()).unwrap_or(0);
    let sent = Arc::new(AtomicUsize::new(0));
    let s2 = sent.clone();
    let total = 256 * MIB;
    thread::spawn(move || {
        if let Some(Ok(mut k)) = l.incoming().next() {
            let _ = read_head(&mut k);
            let _ = k.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {total}\r\n\r\n").as_bytes());
            let chunk = vec![1u8; 64 * 1024];
            while s2.load(Ordering::SeqCst) < total {
                if k.write_all(&chunk).is_err() {
                    break;
                }
                s2.fetch_add(chunk.len(), Ordering::SeqCst);
            }
        }
    });
    let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap_or_else(|_| unreachable!());
    let _ = c.write_all(format!("GET http://127.0.0.1:{d}/big HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").as_bytes());
    thread::sleep(Duration::from_secs(2));
    let stalled = sent.load(Ordering::SeqCst);
    assert_eq!(stalled <= 64 * MIB, true, "안 읽는 동안 목적지가 보낸 양 {stalled} ≤ 64MiB(쌓아 두지 않음)");
    assert_eq!(log.bytes() <= 2 * MIB, true, "기록은 앞 1MiB만: {}", log.bytes());
    // 긍정 전제: 읽기 시작하면 끝까지 온다
    let _ = c.set_read_timeout(Some(Duration::from_secs(30)));
    let mut n = 0usize;
    let mut b = vec![0u8; 256 * 1024];
    loop {
        match c.read(&mut b) {
            Ok(m) if m > 0 => n += m,
            _ => break,
        }
    }
    assert_eq!(n > total, true, "읽기 시작한 뒤 머리 + 256MiB를 모두 받음: {n}");
    assert_eq!(stalled > 0, true, "긍정 전제: 목적지는 보내기 시작했음");
}
