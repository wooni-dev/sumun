// [CORE-2] 요청 방어 — 회귀(구현 전에도 통과해야 정상, O9): C3·C8·C14·C30·C36, 오탐 F5·F6, HTTP/1.0
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use sumun::core::flow::{Flow, FlowLog};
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

struct Dest {
    port: u16,
    accepted: Arc<AtomicUsize>,
    got: Arc<Mutex<Vec<Vec<u8>>>>,
}

impl Dest {
    fn count(&self) -> usize {
        thread::sleep(Duration::from_millis(400));
        self.accepted.load(Ordering::SeqCst)
    }
    fn requests(&self) -> Vec<Vec<u8>> {
        thread::sleep(Duration::from_millis(400));
        self.got.lock().unwrap().clone()
    }
}

fn dest(reply: Vec<u8>) -> Dest {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let got = Arc::new(Mutex::new(Vec::new()));
    let (a, g) = (accepted.clone(), got.clone());
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(mut k) = c else { continue };
            a.fetch_add(1, Ordering::SeqCst);
            let (g, reply) = (g.clone(), reply.clone());
            thread::spawn(move || {
                k.set_read_timeout(Some(Duration::from_millis(300))).ok();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 65536];
                loop {
                    match k.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                g.lock().unwrap().push(buf);
                k.write_all(&reply).ok();
            });
        }
    });
    Dest { port, accepted, got }
}

const OK: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok";

fn send(port: u16, raw: &[u8]) -> Vec<u8> {
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return Vec::new() };
    c.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    let _ = c.write_all(raw);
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

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).to_string()
}

fn settle(log: &FlowLog) -> Vec<Flow> {
    thread::sleep(Duration::from_millis(500));
    log.since(0)
}

fn get(d: u16, path: &str) -> String {
    format!("GET http://127.0.0.1:{d}{path} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n")
}

#[test]
fn non_http_schemes_are_400_without_any_outbound_connection() {
    // C8: https absolute-form·ftp·file은 바깥으로 나가지 않는다(CONNECT는 CORE-3)
    let p = proxy();
    let d = dest(OK.to_vec());
    let targets = [format!("https://127.0.0.1:{}/x", d.port), format!("ftp://127.0.0.1:{}/x", d.port), "file:///C:/Windows/win.ini".to_string()];
    for t in &targets {
        let res = text(&send(p.port, format!("GET {t} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", d.port).as_bytes()));
        assert!(res.starts_with("HTTP/1.1 400"));
        assert!(!res.contains("win.ini"));
    }
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), targets.len());
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("bad-request")));
}

#[test]
fn origin_form_with_any_host_is_400_and_never_relayed() {
    // C3: 프록시 포트로 온 origin-form을 Host 헤더로 중계하지 않는다
    let p = proxy();
    let d = dest(OK.to_vec());
    let res = text(&send(p.port, format!("GET /x-zq7 HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", d.port).as_bytes()));
    assert!(res.starts_with("HTTP/1.1 400"));
    assert!(!res.contains("x-zq7"));
    assert_eq!(d.count(), 0);
}

#[test]
fn proxy_environment_variables_are_ignored_for_outbound_connections() {
    // C36: HTTP_PROXY류가 프록시 자신이나 다른 곳을 가리켜도 목적지에 직접 연결한다
    let p = proxy();
    let decoy = dest(OK.to_vec());
    for k in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"] {
        std::env::set_var(k, format!("http://127.0.0.1:{}", decoy.port));
    }
    let d = dest(OK.to_vec());
    let res = text(&send(p.port, get(d.port, "/env").as_bytes()));
    assert!(res.starts_with("HTTP/1.1 200"));
    assert_eq!(d.count(), 1);
    assert_eq!(decoy.count(), 0);
    assert_eq!(settle(&p.log).len(), 1);
}

#[test]
fn latin1_header_values_and_utf8_paths_are_relayed_as_bytes() {
    // F6·C14: 중계는 바이트 그대로, 기록은 패닉 없이
    let p = proxy();
    let d = dest(OK.to_vec());
    let mut raw = format!("GET http://127.0.0.1:{0}/한글?q=값 HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nX-Name: caf", d.port).into_bytes();
    raw.extend_from_slice(b"\xE9\r\n\r\n");
    let res = text(&send(p.port, &raw));
    assert!(res.starts_with("HTTP/1.1 200"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    assert!(reqs[0].windows(5).any(|w| w == b"caf\xE9\r"));
    assert!(text(&reqs[0]).starts_with("GET /한글?q=값 HTTP/1.1\r\n"));
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].url, format!("http://127.0.0.1:{}/한글?q=값", d.port));
}

#[test]
fn hundred_request_headers_and_thousand_response_headers_pass() {
    // F5·Q10: 경계값은 통과
    let p = proxy();
    let mut reply = String::from("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n");
    for i in 0..999 {
        reply.push_str(&format!("X-R{i}: v\r\n"));
    }
    reply.push_str("\r\nok");
    let d = dest(reply.into_bytes());
    let mut raw = format!("GET http://127.0.0.1:{0}/edge HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\n", d.port);
    for i in 0..99 {
        raw.push_str(&format!("X-H{i}: v\r\n"));
    }
    raw.push_str("\r\n");
    let res = text(&send(p.port, raw.as_bytes()));
    assert!(res.starts_with("HTTP/1.1 200"));
    assert_eq!(res.to_ascii_lowercase().matches("\r\nx-r").count(), 999);
    assert!(res.ends_with("\r\n\r\nok"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    assert_eq!(text(&reqs[0]).to_ascii_lowercase().matches("\r\nx-h").count(), 99);
}

#[test]
fn http_1_0_client_is_relayed() {
    // F9: HTTP/1.0 클라이언트
    let p = proxy();
    let d = dest(OK.to_vec());
    let res = text(&send(p.port, format!("GET http://127.0.0.1:{}/old HTTP/1.0\r\n\r\n", d.port).as_bytes()));
    assert!(res.starts_with("HTTP/1.1 200"));
    assert!(res.ends_with("dest-ok"));
    assert_eq!(d.count(), 1);
}

#[test]
fn huge_content_length_is_rejected_and_the_proxy_keeps_serving() {
    // C14: 아주 큰 Content-Length에도 살아 있다
    let p = proxy();
    let d = dest(OK.to_vec());
    let res = text(&send(p.port, format!("POST http://127.0.0.1:{0}/huge HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nContent-Length: 99999999999999999999\r\n\r\n", d.port).as_bytes()));
    assert!(res.starts_with("HTTP/1.1 400"));
    assert_eq!(d.count(), 0);
    assert!(text(&send(p.port, get(d.port, "/after").as_bytes())).starts_with("HTTP/1.1 200"));
}

#[test]
fn product_source_has_no_print_or_debug_macros() {
    // C30: 기록 내용이 stdout·stderr로 나가는 길(println!·eprintln!·print!·eprint!·dbg!)이 제품 코드에 없다
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    let mut stack = vec![root];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).unwrap() {
            let path = e.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|x| x == "rs") {
                files.push(path);
            }
        }
    }
    // 긍정 전제: 제품 파일을 실제로 읽었다
    assert!(files.iter().any(|f| f.ends_with("relay.rs")));
    assert!(files.len() >= 5);
    for f in &files {
        let src = std::fs::read_to_string(f).unwrap();
        for m in ["println!", "eprintln!", "print!(", "eprint!(", "dbg!("] {
            assert!(!src.contains(m));
        }
    }
}
