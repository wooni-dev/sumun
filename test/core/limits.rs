// [CORE-3] 자원 한도와 시간 제한 — 새 동작 (core3-cases.md T13~T17, 결정 K1·K2·K5·K8, 오탐 G1)
// 한도는 Limits 값으로 받는다. 테스트는 작은 값으로 빠르게 보고, 기본값(결정 값)은 따로 확인한다.
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use socket2::SockRef;
use sumun::core::flow::FlowLog;
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_with, tune, Limits};

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn proxy_with(l: Limits) -> Proxy {
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            let log = Arc::new(FlowLog::new());
            serve_with(b, log.clone(), l);
            return Proxy { port: p, log };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn lim(max_conns: usize, head: u64, connect: u64, response: u64) -> Limits {
    Limits {
        max_conns,
        head_total: Duration::from_millis(head),
        connect_total: Duration::from_millis(connect),
        response_head: Duration::from_millis(response),
    }
}

fn server<F: Fn(TcpStream) + Send + Sync + 'static>(f: F) -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let f = Arc::new(f);
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(k) = c else { continue };
            let f = f.clone();
            thread::spawn(move || f(k));
        }
    });
    port
}

fn ok_server() -> u16 {
    server(|mut k| {
        k.set_read_timeout(Some(Duration::from_millis(300))).ok();
        let mut buf = [0u8; 4096];
        let _ = k.read(&mut buf);
        k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok").ok();
    })
}

fn read_all(c: &mut TcpStream) -> Vec<u8> {
    let mut out = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => out.extend_from_slice(&buf[..n]),
        }
    }
    out
}

fn send(port: u16, raw: &str, wait: Duration) -> String {
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    c.set_read_timeout(Some(wait)).unwrap();
    let _ = c.write_all(raw.as_bytes());
    String::from_utf8_lossy(&read_all(&mut c)).to_string()
}

fn get(d: u16, path: &str) -> String {
    format!("GET http://127.0.0.1:{d}{path} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n")
}

fn is_plain(res: &str, code: u16) -> bool {
    let lower = res.to_ascii_lowercase();
    res.starts_with(&format!("HTTP/1.1 {code} "))
        && lower.contains("\r\ncontent-type: text/plain; charset=utf-8\r\n")
        && lower.contains("\r\nx-content-type-options: nosniff\r\n")
}

#[test]
fn default_limits_are_the_decided_values() {
    // K1·K2
    let d = Limits::default();
    assert_eq!(d.max_conns, 1000);
    assert_eq!(d.head_total, Duration::from_secs(30));
    assert_eq!(d.connect_total, Duration::from_secs(10));
    assert_eq!(d.response_head, Duration::from_secs(300));
}

#[test]
fn tune_turns_on_tcp_keepalive() {
    // K5
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let s = TcpStream::connect(l.local_addr().unwrap()).unwrap();
    // 긍정 전제: 기본은 꺼져 있다
    assert!(!SockRef::from(&s).keepalive().unwrap());
    tune(&s);
    assert!(SockRef::from(&s).keepalive().unwrap());
}

// 1바이트씩 300ms 간격으로 끝없이 보내다가, 연결이 닫히면 (닫힌 시각, 받은 응답)
fn drip(port: u16, start: &str) -> (Duration, String) {
    let t = Instant::now();
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return (Duration::MAX, String::new()) };
    c.set_read_timeout(Some(Duration::from_millis(250))).unwrap();
    let _ = c.write_all(start.as_bytes());
    let mut got = Vec::new();
    let mut buf = [0u8; 4096];
    while t.elapsed() < Duration::from_secs(8) {
        match c.read(&mut buf) {
            Ok(0) => return (t.elapsed(), String::from_utf8_lossy(&got).to_string()),
            Ok(n) => got.extend_from_slice(&buf[..n]),
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => return (t.elapsed(), String::from_utf8_lossy(&got).to_string()),
        }
        if c.write_all(b"a").is_err() {
            let _ = c.read(&mut buf).map(|n| got.extend_from_slice(&buf[..n]));
            return (t.elapsed(), String::from_utf8_lossy(&got).to_string());
        }
    }
    (Duration::MAX, String::from_utf8_lossy(&got).to_string())
}

#[test]
fn slow_heads_get_408_within_the_total_and_silent_connections_close_without_a_row() {
    // T13·K2①: 머리 총 시간 2초. 평문·CONNECT를 조금씩 끄는 연결은 408·기록 timeout, 아무것도 안 보내는 연결은 기록 없이 닫힘
    let p = proxy_with(lim(100, 2000, 3000, 5000));
    let d = ok_server();
    let pp = p.port;
    let plain = thread::spawn(move || drip(pp, &format!("GET http://127.0.0.1:{d}/slow HTTP/1.1\r\nX-Drip: ")));
    let tunnel = thread::spawn(move || drip(pp, &format!("CONNECT 127.0.0.1:{d} HTTP/1.1\r\nX-Drip: ")));
    let silent = thread::spawn(move || {
        let t = Instant::now();
        let Ok(mut c) = TcpStream::connect(("127.0.0.1", pp)) else { return Duration::MAX };
        c.set_read_timeout(Some(Duration::from_secs(8))).unwrap();
        let mut b = [0u8; 16];
        let _ = c.read(&mut b);
        t.elapsed()
    });
    // 긍정 전제: 한도 안에 끝낸 느린 요청은 200
    let mut c = TcpStream::connect(("127.0.0.1", p.port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let whole = get(d, "/in-time");
    for part in whole.as_bytes().chunks(whole.len() / 3 + 1) {
        c.write_all(part).unwrap();
        thread::sleep(Duration::from_millis(300));
    }
    assert!(String::from_utf8_lossy(&read_all(&mut c)).starts_with("HTTP/1.1 200"));

    let (t1, r1) = plain.join().unwrap();
    let (t2, r2) = tunnel.join().unwrap();
    let t3 = silent.join().unwrap();
    assert!(t1 < Duration::from_secs(4));
    assert!(t2 < Duration::from_secs(4));
    assert!(t3 < Duration::from_secs(4));
    assert!(is_plain(&r1, 408));
    assert!(is_plain(&r2, 408));
    thread::sleep(Duration::from_millis(300));
    let flows = p.log.since(0);
    assert_eq!(flows.iter().filter(|f| f.error.as_deref() == Some("timeout")).count(), 2);
    assert_eq!(flows.len(), 3);
}

#[test]
fn connections_over_the_limit_get_503_quickly_and_capacity_comes_back() {
    // T14·K1: 한도 5. 놀고 있는 5개가 있으면 6번째는 1초 안에 503·기록 busy, 하나를 닫으면 다시 받는다
    let p = proxy_with(lim(5, 10_000, 3000, 5000));
    let d = ok_server();
    let mut idle: Vec<TcpStream> = (0..5).map(|_| TcpStream::connect(("127.0.0.1", p.port)).unwrap()).collect();
    thread::sleep(Duration::from_millis(300));
    let t = Instant::now();
    let res = send(p.port, &get(d, "/sixth"), Duration::from_secs(2));
    assert!(t.elapsed() < Duration::from_secs(1));
    assert!(is_plain(&res, 503));
    thread::sleep(Duration::from_millis(200));
    assert!(p.log.since(0).iter().any(|f| f.error.as_deref() == Some("busy")));
    idle.pop();
    thread::sleep(Duration::from_millis(500));
    let t = Instant::now();
    assert!(send(p.port, &get(d, "/again"), Duration::from_secs(2)).starts_with("HTTP/1.1 200"));
    assert!(t.elapsed() < Duration::from_secs(1));
    drop(idle);
}

fn full_backlog() -> (TcpListener, u16, Vec<TcpStream>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let mut held = Vec::new();
    for _ in 0..400 {
        match TcpStream::connect_timeout(&addr, Duration::from_millis(300)) {
            Ok(s) => held.push(s),
            Err(_) => break,
        }
    }
    (l, port, held)
}

#[test]
fn connect_phase_is_capped_in_total_even_with_several_addresses() {
    // T15·K2②: 연결 합계 2초. 127.0.0.1만, localhost(::1 거절 ~2초 + 127.0.0.1 무응답) 둘 다 2+2초 안에 502·unreachable
    let p = proxy_with(lim(100, 5000, 2000, 5000));
    let (_l, port, held) = full_backlog();
    assert!(held.len() >= 100);
    for host in ["127.0.0.1", "localhost"] {
        let t = Instant::now();
        let res = send(p.port, &format!("GET http://{host}:{port}/ HTTP/1.1\r\nHost: {host}:{port}\r\n\r\n"), Duration::from_secs(8));
        assert!(t.elapsed() < Duration::from_secs(4));
        assert!(is_plain(&res, 502));
    }
    let flows = p.log.since(0);
    assert_eq!(flows.len(), 2);
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("unreachable")));
    // 긍정 전제: 받아 주는 목적지는 성공
    let d = ok_server();
    assert!(send(p.port, &get(d, "/fine"), Duration::from_secs(3)).starts_with("HTTP/1.1 200"));
}

#[test]
fn destination_that_never_answers_gets_504_and_does_not_block_others() {
    // T16·K2③: 응답 머리 대기 2초
    let p = proxy_with(lim(100, 5000, 3000, 2000));
    let mute = server(|mut k| {
        k.set_read_timeout(Some(Duration::from_millis(300))).ok();
        let mut buf = [0u8; 4096];
        let _ = k.read(&mut buf);
        thread::sleep(Duration::from_secs(10));
    });
    let pp = p.port;
    let waiting = thread::spawn(move || {
        let t = Instant::now();
        let r = send(pp, &get(mute, "/mute"), Duration::from_secs(8));
        (t.elapsed(), r)
    });
    thread::sleep(Duration::from_millis(300));
    let d = ok_server();
    let t = Instant::now();
    assert!(send(p.port, &get(d, "/other"), Duration::from_secs(2)).starts_with("HTTP/1.1 200"));
    assert!(t.elapsed() < Duration::from_secs(1));
    let (took, res) = waiting.join().unwrap();
    assert!(took < Duration::from_secs(4));
    assert!(is_plain(&res, 504));
    assert!(p.log.since(0).iter().any(|f| f.error.as_deref() == Some("timeout") && f.url.ends_with("/mute")));
}

#[repr(C)]
#[derive(Default)]
struct Pmc {
    cb: u32,
    page_fault_count: u32,
    peak_working_set: usize,
    working_set: usize,
    quota_peak_paged: usize,
    quota_paged: usize,
    quota_peak_nonpaged: usize,
    quota_nonpaged: usize,
    pagefile: usize,
    peak_pagefile: usize,
    private: usize,
}

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn K32GetProcessMemoryInfo(h: isize, p: *mut Pmc, cb: u32) -> i32;
}

fn private_bytes() -> usize {
    let mut m = Pmc { cb: std::mem::size_of::<Pmc>() as u32, ..Default::default() };
    // SAFETY: 크기를 맞춘 구조체 포인터를 넘긴다
    unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut m, m.cb) };
    m.private
}

#[test]
fn tunnel_backpressure_keeps_memory_bounded_and_loses_nothing() {
    // T17·K8: 클라이언트가 읽지 않는 동안 목적지가 64MiB를 보내도 프록시 메모리는 +32MiB 이하, 나중에 전부 도착
    const TOTAL: u64 = 64 * 1024 * 1024;
    let p = proxy_with(Limits::default());
    let sent = Arc::new(AtomicU64::new(0));
    let s2 = sent.clone();
    let d = server(move |mut k| {
        let chunk = vec![0x5au8; 64 * 1024];
        let mut left = TOTAL;
        while left > 0 {
            let n = left.min(chunk.len() as u64) as usize;
            if k.write_all(&chunk[..n]).is_err() {
                return;
            }
            left -= n as u64;
            s2.fetch_add(n as u64, Ordering::SeqCst);
        }
    });
    let base = private_bytes();
    let mut c = TcpStream::connect(("127.0.0.1", p.port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(6))).unwrap();
    c.write_all(format!("CONNECT 127.0.0.1:{d} HTTP/1.1\r\n\r\n").as_bytes()).unwrap();
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match c.read(&mut b) {
            Ok(1) => head.push(b[0]),
            _ => break,
        }
    }
    assert!(head.starts_with(b"HTTP/1.1 200"));
    // 보내는 쪽이 멈출 때까지(300ms 동안 늘지 않음) 기다린다
    let mut last = u64::MAX;
    let stalled = (0..40).any(|_| {
        thread::sleep(Duration::from_millis(300));
        let now = sent.load(Ordering::SeqCst);
        let same = now == last;
        last = now;
        same
    });
    assert!(stalled);
    assert!(sent.load(Ordering::SeqCst) < TOTAL);
    let grew = private_bytes().saturating_sub(base);
    assert!(grew < 32 * 1024 * 1024);
    let mut total = 0u64;
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                assert!(buf[..n].iter().all(|&x| x == 0x5a));
                total += n as u64;
            }
        }
    }
    assert_eq!(total, TOTAL);
}
