// [CORE-3] 회귀(구현 전에도 통과해야 정상, O9): T9 소문자 connect, T10 실패한 CONNECT 뒤에 붙은 바이트, G1 머리 뒤 조용한 응답 몸
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use sumun::core::flow::FlowLog;
use sumun::core::listen::bind_both;
use sumun::core::relay::serve;

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn proxy() -> Proxy {
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            let log = Arc::new(FlowLog::new());
            serve(b, log.clone());
            return Proxy { port: p, log };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn server<F: Fn(TcpStream) + Send + Sync + 'static>(f: F) -> (u16, Arc<AtomicUsize>) {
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
    (port, accepted)
}

fn ok_server() -> (u16, Arc<AtomicUsize>) {
    server(|mut k| {
        k.set_read_timeout(Some(Duration::from_millis(300))).ok();
        let mut buf = [0u8; 4096];
        let _ = k.read(&mut buf);
        k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok").ok();
    })
}

fn send(port: u16, raw: &[u8]) -> String {
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    c.set_read_timeout(Some(Duration::from_secs(6))).unwrap();
    let _ = c.write_all(raw);
    let mut out = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => out.extend_from_slice(&buf[..n]),
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

#[test]
fn lowercase_connect_does_not_open_a_tunnel() {
    // T9: 메서드는 대소문자를 가린다
    let p = proxy();
    let (d, n) = ok_server();
    let res = send(p.port, format!("connect 127.0.0.1:{d} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").as_bytes());
    assert!(res.starts_with("HTTP/1.1 400"));
    thread::sleep(Duration::from_millis(300));
    assert_eq!(n.load(Ordering::SeqCst), 0);
    assert_eq!(p.log.since(0).len(), 1);
}

#[test]
fn bytes_after_a_rejected_connect_are_not_a_second_request() {
    // T10: 응답은 하나뿐이고 클라이언트가 실제로 받는다, 붙은 GET은 어디로도 가지 않는다
    let p = proxy();
    let (e, n) = ok_server();
    let raw = format!("CONNECT <svg/onload=alert(1)>:443 HTTP/1.1\r\n\r\nGET http://127.0.0.1:{e}/smuggled HTTP/1.1\r\nHost: 127.0.0.1:{e}\r\n\r\n");
    let res = send(p.port, raw.as_bytes());
    assert!(res.starts_with("HTTP/1.1 400"));
    assert_eq!(res.matches("HTTP/1.1 ").count(), 1);
    assert!(!res.contains("svg"));
    thread::sleep(Duration::from_millis(300));
    assert_eq!(n.load(Ordering::SeqCst), 0);
    // 긍정 전제: 붙은 바이트 없이도 같은 코드
    assert!(send(p.port, b"CONNECT <svg/onload=alert(1)>:443 HTTP/1.1\r\n\r\n").starts_with("HTTP/1.1 400"));
}

#[test]
fn quiet_response_body_after_the_head_is_not_cut() {
    // G1: 머리를 받은 뒤의 몸이 잠깐 조용해도 끊지 않는다(SSE·롱폴)
    let p = proxy();
    let (d, _) = server(|mut k| {
        k.set_read_timeout(Some(Duration::from_millis(300))).ok();
        let mut buf = [0u8; 4096];
        let _ = k.read(&mut buf);
        k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\n").ok();
        thread::sleep(Duration::from_millis(2500));
        k.write_all(b"late").ok();
    });
    let res = send(p.port, format!("GET http://127.0.0.1:{d}/sse HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").as_bytes());
    assert!(res.starts_with("HTTP/1.1 200"));
    assert!(res.ends_with("\r\n\r\nlate"));
}
