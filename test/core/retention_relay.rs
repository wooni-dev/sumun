// [CORE-5d] 프록시 단위 보관 상한 — 새 동작 (core5-cases.md V9·U1, 결정 S4). 역압 V15는 retention_regression.rs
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

// V9·U1: 1MiB 업로드 40개를 16MiB 상한의 기록에 — 중계는 모두 전부, 기록이 세는 바이트는 늘 상한 안, 오래된 것부터 지움
#[test]
fn v9_u1_uploads_over_small_budget_keep_bytes_under_cap() {
    let log = Arc::new(FlowLog::with_budget(Budget { max_rows: 10_000, max_bytes: 16 * MIB }));
    let port = proxy(log.clone());
    let l = listener();
    let d = l.local_addr().map(|a| a.port()).unwrap_or(0);
    let got = Arc::new(AtomicUsize::new(0));
    let g2 = got.clone();
    thread::spawn(move || {
        for k in l.incoming().flatten() {
            let g = g2.clone();
            thread::spawn(move || {
                let mut k = k;
                let head = read_head(&mut k);
                let i = head.windows(4).position(|w| w == b"\r\n\r\n").map_or(0, |i| i + 4);
                let mut n = head.len() - i;
                let mut b = [0u8; 64 * 1024];
                while n < MIB {
                    match k.read(&mut b) {
                        Ok(m) if m > 0 => n += m,
                        _ => break,
                    }
                }
                g.fetch_add(n, Ordering::SeqCst);
                let _ = k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
            });
        }
    });
    let body = vec![9u8; MIB];
    let mut peak = 0;
    for i in 0..40 {
        let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else { continue };
        let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
        let mut raw = format!("POST http://127.0.0.1:{d}/up{i} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\nContent-Length: {MIB}\r\n\r\n").into_bytes();
        raw.extend_from_slice(&body);
        let _ = s.write_all(&raw);
        let mut out = Vec::new();
        let _ = s.read_to_end(&mut out);
        assert_eq!(out.starts_with(b"HTTP/1.1 200"), true, "업로드 {i} 200");
        peak = peak.max(log.bytes());
    }
    assert_eq!(got.load(Ordering::SeqCst), 40 * MIB, "목적지가 40MiB를 모두 받음(U1)");
    assert_eq!(peak <= 16 * MIB, true, "요청마다 잰 최대 {peak} ≤ 16MiB");
    assert_eq!(log.evicted() >= 24, true, "오래된 것부터 지움: {}", log.evicted());
    let last = log.since(0).into_iter().last();
    assert_eq!(last.map(|f| (f.url.ends_with("/up39"), f.req_size)), Some((true, Some(MIB as u64))), "가장 최근 줄은 남음");
}
