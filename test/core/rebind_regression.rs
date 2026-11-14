// [CORE-4] 회귀 — 구현 전에도 통과해야 정상 (core4-cases.md G3·G8, red 대상 아님)
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use sumun::core::flow::FlowLog;
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_with, Limits};

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn proxy() -> u16 {
    let l = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(3), response_head: Duration::from_secs(5) };
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            serve_with(b, Arc::new(FlowLog::new()), l);
            return p;
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn dest(addr: &str) -> u16 {
    let l = TcpListener::bind(addr).unwrap();
    let port = l.local_addr().unwrap().port();
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(mut k) = c else { continue };
            thread::spawn(move || {
                k.set_read_timeout(Some(Duration::from_millis(500))).ok();
                let mut buf = [0u8; 4096];
                let _ = k.read(&mut buf);
                k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok").ok();
            });
        }
    });
    port
}

fn status(port: u16, url: &str) -> u16 {
    let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(8))).unwrap();
    let _ = c.write_all(format!("GET {url} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes());
    let mut out = Vec::new();
    let _ = c.read_to_end(&mut out);
    String::from_utf8_lossy(&out).split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0)
}

#[test]
fn g3_loopback_ip_literals_are_allowed() {
    let p = proxy();
    let d4 = dest("127.0.0.1:0");
    let d6 = dest("[::1]:0");
    assert_eq!(status(p, &format!("http://127.0.0.1:{d4}/")), 200);
    assert_eq!(status(p, &format!("http://[::1]:{d6}/")), 200);
}

#[test]
fn g8_slow_names_do_not_block_other_requests() {
    let p = proxy();
    let d = dest("127.0.0.1:0");
    // 없는 점 없는 이름은 이 PC에서 해석에 1초 넘게 걸린다(core4-cases.md resolve)
    let slow: Vec<_> = (0..5).map(|i| thread::spawn(move || status(p, &format!("http://sumun-no-such-host-{i}:8080/")))).collect();
    thread::sleep(Duration::from_millis(100));
    let t = Instant::now();
    assert_eq!(status(p, &format!("http://127.0.0.1:{d}/")), 200);
    assert_eq!(t.elapsed() < Duration::from_millis(1000), true, "정상 요청: {:?}", t.elapsed());
    for s in slow {
        assert_ne!(s.join().unwrap(), 200);
    }
}
