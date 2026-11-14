// [CORE-3] CONNECT 터널 — 새 동작 (core3-cases.md T1~T8·T11·T12, 오탐 G1·G7, 결정 K3·K4·K6·K7)
use std::io::{ErrorKind, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use socket2::SockRef;
use sumun::core::flow::{Flow, FlowLog};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_with, Limits};
use sumun::core::tunnel::parse_authority;

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn limits() -> Limits {
    Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(3), response_head: Duration::from_secs(5) }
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

fn proxy() -> Proxy {
    proxy_with(limits())
}

// 목적지: 연결마다 f를 새 스레드에서 부른다
struct Server {
    port: u16,
    accepted: Arc<AtomicUsize>,
}

impl Server {
    fn count(&self) -> usize {
        thread::sleep(Duration::from_millis(300));
        self.accepted.load(Ordering::SeqCst)
    }
}

fn server<F: Fn(TcpStream) + Send + Sync + 'static>(f: F) -> Server {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let a = accepted.clone();
    let f = Arc::new(f);
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(k) = c else { continue };
            a.fetch_add(1, Ordering::SeqCst);
            let f = f.clone();
            thread::spawn(move || f(k));
        }
    });
    Server { port, accepted }
}

// 받은 바이트를 EOF까지 모으는 목적지
fn collector() -> (Server, Arc<Mutex<Vec<u8>>>, Arc<AtomicBool>) {
    let got = Arc::new(Mutex::new(Vec::new()));
    let done = Arc::new(AtomicBool::new(false));
    let (g, d) = (got.clone(), done.clone());
    let s = server(move |mut k| {
        k.set_read_timeout(Some(Duration::from_secs(5))).ok();
        let mut buf = [0u8; 65536];
        loop {
            match k.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => g.lock().unwrap().extend_from_slice(&buf[..n]),
            }
        }
        d.store(true, Ordering::SeqCst);
    });
    (s, got, done)
}

fn ok_server() -> Server {
    server(|mut k| {
        k.set_read_timeout(Some(Duration::from_millis(300))).ok();
        let mut buf = [0u8; 4096];
        let _ = k.read(&mut buf);
        k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok").ok();
    })
}

// CONNECT 머리 + extra를 write 한 번으로 보내고, 응답 머리(빈 줄까지)만 한 바이트씩 읽는다 — 터널 바이트를 먹지 않게
fn open(port: u16, target: &str, extra: &[u8]) -> (TcpStream, String) {
    let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(6))).unwrap();
    let mut raw = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n").into_bytes();
    raw.extend_from_slice(extra);
    let _ = c.write_all(&raw);
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match c.read(&mut b) {
            Ok(1) => head.push(b[0]),
            _ => break,
        }
    }
    (c, String::from_utf8_lossy(&head).to_string())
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

fn wait_until(ms: u64, mut f: impl FnMut() -> bool) -> bool {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        if f() {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    f()
}

fn flows_for(log: &FlowLog, url: &str) -> Vec<Flow> {
    log.changed_since(0).into_iter().filter(|f| f.url == url).collect()
}

fn is_plain(res: &str, code: u16) -> bool {
    let lower = res.to_ascii_lowercase();
    res.starts_with(&format!("HTTP/1.1 {code} "))
        && lower.contains("\r\ncontent-type: text/plain; charset=utf-8\r\n")
        && lower.contains("\r\nx-content-type-options: nosniff\r\n")
}

#[test]
fn first_packet_bytes_reach_the_destination_unchanged() {
    // T1·T11: 같은 write에 실린 바이트(ClientHello 흉내)가 그대로, 200 머리는 길이 헤더 없이
    let p = proxy();
    let (srv, got, done) = collector();
    let mut mark = vec![0x16, 0x03, 0x01, 0x00, 0xff, b'\r', b'\n', b'\r', b'\n', 0x00];
    mark.extend_from_slice(b"GET / HTTP/1.1\r\n\r\ntail-zq7");
    let (c, head) = open(p.port, &format!("127.0.0.1:{}", srv.port), &mark);
    assert_eq!(head, "HTTP/1.1 200 Connection Established\r\n\r\n");
    c.shutdown(Shutdown::Write).ok();
    assert!(wait_until(3000, || done.load(Ordering::SeqCst)));
    assert_eq!(srv.count(), 1);
    assert_eq!(*got.lock().unwrap(), mark);
}

#[test]
fn http_inside_the_tunnel_is_not_interpreted() {
    // T2: 터널 안의 GET·CONNECT는 목적지 D로 그대로, E에는 아무것도
    let p = proxy();
    let (d, got, done) = collector();
    let e = ok_server();
    let inner_get = format!("GET http://127.0.0.1:{}/inner HTTP/1.1\r\n\r\n", e.port);
    let inner_connect = format!("CONNECT 127.0.0.1:{} HTTP/1.1\r\n\r\n", e.port);
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), inner_get.as_bytes());
    assert!(head.starts_with("HTTP/1.1 200"));
    thread::sleep(Duration::from_millis(200));
    c.write_all(inner_connect.as_bytes()).unwrap();
    c.shutdown(Shutdown::Write).ok();
    assert!(wait_until(3000, || done.load(Ordering::SeqCst)));
    assert_eq!(*got.lock().unwrap(), format!("{inner_get}{inner_connect}").into_bytes());
    assert_eq!(e.count(), 0);
    assert_eq!(p.log.since(0).len(), 1);
    // 긍정 전제: 같은 GET을 터널 없이 보내면 E가 받는다
    let mut direct = TcpStream::connect(("127.0.0.1", p.port)).unwrap();
    direct.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    direct.write_all(inner_get.as_bytes()).unwrap();
    let _ = read_all(&mut direct);
    assert_eq!(e.count(), 1);
}

#[test]
fn client_half_close_still_gets_the_reply_written_after_eof() {
    // T3 (a)·G8
    let p = proxy();
    let d = server(|mut k| {
        k.set_read_timeout(Some(Duration::from_secs(5))).ok();
        let _ = read_all(&mut k);
        k.write_all(b"REPLY-AFTER-EOF").ok();
    });
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
    c.write_all(b"ping").unwrap();
    c.shutdown(Shutdown::Write).unwrap();
    assert_eq!(read_all(&mut c), b"REPLY-AFTER-EOF");
}

#[test]
fn destination_speaks_first_and_half_closes_then_client_can_still_send() {
    // T3 (b)·G7: 목적지가 먼저 말하고 쓰기를 닫아도, 클라이언트가 나중에 보낸 바이트가 도착한다
    let p = proxy();
    let (tx, rx) = mpsc::channel();
    let d = server(move |mut k| {
        k.write_all(b"HELLO").ok();
        k.shutdown(Shutdown::Write).ok();
        k.set_read_timeout(Some(Duration::from_secs(5))).ok();
        tx.send(read_all(&mut k)).ok();
    });
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
    assert_eq!(read_all(&mut c), b"HELLO");
    c.write_all(b"AFTER").unwrap();
    c.shutdown(Shutdown::Write).unwrap();
    assert_eq!(rx.recv_timeout(Duration::from_secs(4)).unwrap_or_default(), b"AFTER");
}

#[test]
fn reset_on_one_side_closes_the_other_side_and_fills_the_row() {
    // T4: 클라이언트가 RST로 끊으면 조용한 목적지 쪽도 2초 안에 닫히고 기록이 채워진다
    let p = proxy();
    let (tx, rx) = mpsc::channel();
    let d = server(move |mut k| {
        k.set_read_timeout(Some(Duration::from_secs(8))).ok();
        let mut b = [0u8; 1];
        if k.read(&mut b).ok() == Some(1) {
            k.write_all(b"y").ok();
        }
        let mut buf = [0u8; 64];
        let r = k.read(&mut buf);
        tx.send((Instant::now(), r.map_err(|e| e.kind()))).ok();
    });
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
    c.write_all(b"x").unwrap();
    let mut b = [0u8; 1];
    assert_eq!(c.read(&mut b).ok(), Some(1));
    SockRef::from(&c).set_linger(Some(Duration::ZERO)).unwrap();
    let cut = Instant::now();
    drop(c);
    let (closed_at, r) = rx.recv_timeout(Duration::from_secs(4)).unwrap_or((Instant::now() + Duration::from_secs(60), Ok(99)));
    assert!(closed_at.duration_since(cut) < Duration::from_secs(2));
    assert!(!matches!(r, Err(ErrorKind::TimedOut) | Err(ErrorKind::WouldBlock)));
    let url = format!("127.0.0.1:{}", d.port);
    assert!(wait_until(2000, || flows_for(&p.log, &url).first().is_some_and(|f| f.ms.is_some())));
    let f = flows_for(&p.log, &url);
    assert_eq!((f[0].up, f[0].down), (Some(1), Some(1)));
}

#[test]
fn destination_reset_closes_the_quiet_client_side() {
    // T4 반대 방향
    let p = proxy();
    let d = server(|mut k| {
        k.set_read_timeout(Some(Duration::from_secs(5))).ok();
        let mut b = [0u8; 1];
        if k.read(&mut b).ok() == Some(1) {
            k.write_all(b"y").ok();
            thread::sleep(Duration::from_millis(100));
            SockRef::from(&k).set_linger(Some(Duration::ZERO)).ok();
        }
    });
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
    c.write_all(b"x").unwrap();
    let mut b = [0u8; 1];
    assert_eq!(c.read(&mut b).ok(), Some(1));
    let t = Instant::now();
    let mut buf = [0u8; 64];
    let r = c.read(&mut buf).map_err(|e| e.kind());
    assert!(t.elapsed() < Duration::from_secs(2));
    assert!(!matches!(r, Err(ErrorKind::TimedOut) | Err(ErrorKind::WouldBlock)));
}

#[test]
fn sizes_per_direction_and_time_are_recorded_after_200_only() {
    // T5·K4: 200 뒤에 오간 바이트만, 위·아래 따로. 시간은 실제와 가깝다
    let p = proxy();
    let up: Vec<u8> = (0..300_000u32).map(|i| (i * 7 % 251) as u8).collect();
    let down: Vec<u8> = (0..500_000u32).map(|i| (i * 13 % 241) as u8).collect();
    let (tx, rx) = mpsc::channel();
    let down2 = down.clone();
    let d = server(move |mut k| {
        k.set_read_timeout(Some(Duration::from_secs(5))).ok();
        tx.send(read_all(&mut k)).ok();
        k.write_all(&down2).ok();
    });
    let t0 = Instant::now();
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
    c.write_all(&up).unwrap();
    c.shutdown(Shutdown::Write).unwrap();
    let back = read_all(&mut c);
    let elapsed = t0.elapsed().as_millis() as u64;
    assert_eq!(rx.recv_timeout(Duration::from_secs(4)).unwrap_or_default() == up, true);
    assert!(back == down);
    let url = format!("127.0.0.1:{}", d.port);
    assert!(wait_until(2000, || flows_for(&p.log, &url).first().is_some_and(|f| f.ms.is_some())));
    let f = flows_for(&p.log, &url);
    assert_eq!(f.len(), 1);
    assert_eq!(f[0].method, "CONNECT");
    assert_eq!((f[0].status, f[0].error.clone()), (Some(200), None));
    assert_eq!((f[0].up, f[0].down), (Some(300_000), Some(500_000)));
    let ms = f[0].ms.unwrap_or(u64::MAX);
    assert!(ms <= elapsed + 500 && ms + 500 >= elapsed);
}

// accept하지 않는 리스너의 대기열(128)을 채워, 연결 단계에서 응답 없는 목적지를 만든다 [core3-cases backlog]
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
fn row_appears_before_the_connection_completes_and_the_same_row_gets_the_failure() {
    // T6 (a)·(c): 연결이 끝나기 전에 기록, 다른 요청은 막히지 않음, 같은 줄에 실패
    let p = proxy();
    let (_l, port, held) = full_backlog();
    assert!(held.len() >= 100);
    let target = format!("127.0.0.1:{port}");
    let (tx, rx) = mpsc::channel();
    let pp = p.port;
    let t2 = target.clone();
    thread::spawn(move || {
        let (_c, head) = open(pp, &t2, b"");
        tx.send(head).ok();
    });
    assert!(wait_until(1000, || !flows_for(&p.log, &target).is_empty()));
    assert!(rx.try_recv().is_err());
    let first = flows_for(&p.log, &target);
    assert_eq!((first[0].status, first[0].error.clone()), (None, None));
    // 그동안 다른 평문 요청은 1초 안에
    let ok = ok_server();
    let t = Instant::now();
    let mut k = TcpStream::connect(("127.0.0.1", p.port)).unwrap();
    k.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    k.write_all(format!("GET http://127.0.0.1:{0}/x HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\n\r\n", ok.port).as_bytes()).unwrap();
    assert!(String::from_utf8_lossy(&read_all(&mut k)).starts_with("HTTP/1.1 200"));
    assert!(t.elapsed() < Duration::from_secs(1));
    // 연결 한도(3초) + 2초 안에 502, 같은 id에 unreachable
    let head = rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    assert!(is_plain(&head, 502) || head.starts_with("HTTP/1.1 502"));
    let after = flows_for(&p.log, &target);
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].id, first[0].id);
    assert_eq!(after[0].error.as_deref(), Some("unreachable"));
}

#[test]
fn connect_targets_must_be_host_colon_port() {
    // K7·T8
    let valid = [
        ("127.0.0.1:443", ("127.0.0.1", 443)),
        ("[::1]:8443", ("::1", 8443)),
        ("localhost:3000", ("localhost", 3000)),
        ("LOCALHOST:1", ("LOCALHOST", 1)),
        ("localhost.:80", ("localhost.", 80)),
        ("xn--r8jz45g.jp:443", ("xn--r8jz45g.jp", 443)),
        ("a_b-c.test:65535", ("a_b-c.test", 65535)),
        ("[::ffff:127.0.0.1]:9", ("::ffff:127.0.0.1", 9)),
    ];
    for (t, (h, port)) in valid {
        assert_eq!(parse_authority(t), Some((h.to_string(), port)));
    }
    let invalid = [
        "example.com", "example.com:", "example.com:0", "example.com:65536", "example.com:+443", "example.com:0443",
        "example.com:443/path", "http://example.com:443", "example.com:443:443", ":443", "user@example.com:443",
        "::1:443", "[::1]", "[::1%25eth0]:443", "[127.0.0.1]:443", "127.1:443", "0177.0.0.1:443", "*:443",
        "exa%00mple.com:443", "<svg/onload=alert(1)>:443", "例え.jp:443", "a b:443", "[::1]x:443", "",
    ];
    for t in invalid {
        assert_eq!(parse_authority(t), None);
    }
}

#[test]
fn odd_connect_targets_are_400_without_reflection_or_outbound_connection() {
    let p = proxy();
    let decoy = ok_server();
    let d = decoy.port;
    let odd = [
        "<svg/onload=alert(1)>:443".to_string(),
        format!("127.1:{d}"),
        format!(":{d}"),
        format!("127.0.0.1:0{d}"),
        format!("127.0.0.1:+{d}"),
        format!("http://127.0.0.1:{d}"),
        format!("127.0.0.1:{d}/x"),
        format!("user@127.0.0.1:{d}"),
    ];
    for t in &odd {
        let (_c, head) = open(p.port, t, b"");
        assert!(is_plain(&head, 400));
        assert!(!head.contains("svg"));
    }
    assert_eq!(decoy.count(), 0);
    let flows = p.log.since(0);
    assert_eq!(flows.len(), odd.len());
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("bad-request")));
    // 긍정 전제
    let (_c, head) = open(p.port, &format!("127.0.0.1:{d}"), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
}

#[test]
fn connect_to_the_proxy_itself_is_508_with_one_row_each() {
    // T12·K3
    let p = proxy();
    let targets = [
        format!("127.0.0.1:{}", p.port),
        format!("[::1]:{}", p.port),
        format!("localhost:{}", p.port),
        format!("LOCALHOST:{}", p.port),
        format!("localhost.:{}", p.port),
    ];
    for t in &targets {
        let (_c, head) = open(p.port, t, b"");
        assert!(is_plain(&head, 508));
    }
    thread::sleep(Duration::from_millis(300));
    let flows = p.log.changed_since(0);
    assert_eq!(flows.len(), targets.len());
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("loop")));
    // 긍정 전제: 다른 포트는 200
    let other = ok_server();
    let (_c, head) = open(p.port, &format!("127.0.0.1:{}", other.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
}

#[test]
fn quiet_tunnel_outlives_every_limit() {
    // G1·K5: 머리·응답 한도보다 오래 조용해도 터널은 끊기지 않는다
    let p = proxy_with(Limits { max_conns: 100, head_total: Duration::from_secs(1), connect_total: Duration::from_secs(3), response_head: Duration::from_secs(1) });
    let d = server(|mut k| {
        k.set_read_timeout(Some(Duration::from_secs(10))).ok();
        let mut buf = [0u8; 64];
        while let Ok(n) = k.read(&mut buf) {
            if n == 0 || k.write_all(&buf[..n]).is_err() {
                break;
            }
        }
    });
    let (mut c, head) = open(p.port, &format!("127.0.0.1:{}", d.port), b"");
    assert!(head.starts_with("HTTP/1.1 200"));
    thread::sleep(Duration::from_millis(2500));
    c.write_all(b"ping").unwrap();
    let mut buf = [0u8; 4];
    assert!(c.read_exact(&mut buf).is_ok());
    assert_eq!(&buf, b"ping");
}
