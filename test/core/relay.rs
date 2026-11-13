// [CORE-1] 평문 HTTP 하나를 중계하고 기록 (Q9 Via, W2-b 상태 문구는 기록하지 않음, C31 고정 오류 응답, Q11 실패도 기록)
// 프록시 리스너는 테스트가 직접 연다(이 파일은 bind_both가 아니라 serve를 본다).
use std::io::{Read, Write};
use std::net::{Ipv6Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use sumun::core::flow::FlowLog;
use sumun::core::listen::Bound;
use sumun::core::relay::serve;

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
}

fn proxy() -> Proxy {
    let v4 = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = v4.local_addr().unwrap().port();
    let v6 = TcpListener::bind(SocketAddr::from((Ipv6Addr::LOCALHOST, 0))).unwrap();
    let log = Arc::new(FlowLog::new());
    serve(Bound { v4, v6 }, log.clone());
    Proxy { port, log }
}

// 목적지: 요청 하나를 받아 원문을 넘기고 `reply`로 답한다
fn dest(reply: &'static str) -> (u16, mpsc::Receiver<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        if let Ok((mut k, _)) = l.accept() {
            k.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut got = Vec::new();
            let mut buf = [0u8; 4096];
            // 머리 + Content-Length만큼 읽는다
            loop {
                match k.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => got.extend_from_slice(&buf[..n]),
                }
                let text = String::from_utf8_lossy(&got).to_string();
                if let Some(h) = text.find("\r\n\r\n") {
                    let cl = text[..h]
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                        .unwrap_or(0);
                    if got.len() >= h + 4 + cl {
                        break;
                    }
                }
            }
            tx.send(String::from_utf8_lossy(&got).to_string()).ok();
            k.write_all(reply.as_bytes()).ok();
        }
    });
    (port, rx)
}

// 프록시에 원문을 보내고 응답을 끝까지(최대 5초) 읽는다
fn send(port: u16, raw: &str) -> String {
    // 연결·쓰기 실패는 빈 응답으로 — 단언에서 실패로 보이게
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    if c.write_all(raw.as_bytes()).is_err() {
        return String::new();
    }
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => out.extend_from_slice(&buf[..n]),
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn wait_flows(log: &FlowLog, n: usize) -> Vec<sumun::core::flow::Flow> {
    for _ in 0..50 {
        let f = log.since(0);
        if f.len() >= n {
            return f;
        }
        thread::sleep(Duration::from_millis(100));
    }
    log.since(0)
}

#[test]
fn relays_plain_post_with_via_and_records_one_flow() {
    let p = proxy();
    let (d, got) = dest("HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok");
    let res = send(
        p.port,
        &format!("POST http://127.0.0.1:{d}/submit?x=1 HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\nProxy-Connection: keep-alive\r\nCookie: sid=r1\r\nContent-Length: 11\r\n\r\nhello-sumun"),
    );
    assert!(res.starts_with("HTTP/1.1 200"));
    assert!(res.ends_with("dest-ok"));
    let req = got.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    let lower = req.to_ascii_lowercase();
    // 목적지는 origin-form으로 받는다
    assert!(req.starts_with("POST /submit?x=1 HTTP/1.1\r\n"));
    assert!(lower.contains("\r\nvia: 1.1 sumun\r\n"));
    assert!(!lower.contains("proxy-connection"));
    assert!(lower.contains("\r\ncookie: sid=r1\r\n"));
    assert!(req.ends_with("\r\n\r\nhello-sumun"));
    let flows = wait_flows(&p.log, 1);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].method, "POST");
    assert_eq!(flows[0].url, format!("http://127.0.0.1:{d}/submit?x=1"));
    assert_eq!(flows[0].status, Some(200));
    assert_eq!(flows[0].error, None);
}

#[test]
fn origin_form_request_is_400_and_never_reaches_destination() {
    let p = proxy();
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let d = l.local_addr().unwrap().port();
    l.set_nonblocking(true).unwrap();
    let res = send(p.port, &format!("GET /x HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n"));
    assert!(res.starts_with("HTTP/1.1 400"));
    thread::sleep(Duration::from_millis(300));
    assert!(l.accept().is_err());
}

#[test]
fn reason_phrase_is_relayed_but_not_recorded() {
    // W2-b: 목적지가 상태 문구에 HTML을 넣어도 기록에는 상태 코드만
    let p = proxy();
    let (d, _got) = dest("HTTP/1.1 200 <img src=x onerror=alert(1)>\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
    let res = send(p.port, &format!("GET http://127.0.0.1:{d}/r HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n"));
    assert!(res.starts_with("HTTP/1.1 200 <img"));
    let flows = wait_flows(&p.log, 1);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, Some(200));
    let all = format!("{:?}", flows[0]);
    assert!(!all.contains("<img"));
}

#[test]
fn unreachable_destination_gets_fixed_plain_502_and_failure_is_recorded() {
    // C31: 프록시가 만든 오류 응답은 text/plain·nosniff·고정 문구, 입력을 반사하지 않는다. Q11: 실패도 기록
    let p = proxy();
    let closed = {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let res = send(p.port, &format!("GET http://127.0.0.1:{closed}/marker-zq7 HTTP/1.1\r\nHost: 127.0.0.1:{closed}\r\n\r\n"));
    assert!(res.starts_with("HTTP/1.1 502"));
    let lower = res.to_ascii_lowercase();
    assert!(lower.contains("\r\ncontent-type: text/plain; charset=utf-8\r\n"));
    assert!(lower.contains("\r\nx-content-type-options: nosniff\r\n"));
    assert!(!res.contains("marker-zq7"));
    assert!(!res.contains(&closed.to_string()));
    let flows = wait_flows(&p.log, 1);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, None);
    assert_eq!(flows[0].error.as_deref(), Some("unreachable"));
}

#[test]
fn ids_increase_and_since_returns_only_newer_flows() {
    let p = proxy();
    for i in 0..2 {
        let (d, _got) = dest("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
        let res = send(p.port, &format!("GET http://127.0.0.1:{d}/n{i} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n"));
        assert!(res.starts_with("HTTP/1.1 204"));
    }
    let flows = wait_flows(&p.log, 2);
    assert_eq!(flows.len(), 2);
    assert!(flows[0].id < flows[1].id);
    assert_eq!(p.log.since(flows[0].id).len(), 1);
    assert_eq!(p.log.since(flows[1].id).len(), 0);
}
