// [CORE-2] 요청 방어 — 새 동작 (core-cases.md C4~C7·C14·C15, 결정 Q9 Via·Q10 헤더 한도·Q11 거절도 기록, 오탐 F9)
// 프록시는 bind_both로 127.0.0.1과 [::1]의 같은 포트를 연다(루프 판정이 자기 포트를 알아야 해서).
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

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

// 20000~39999에서 두 주소를 모두 연 프록시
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

// 목적지: 연결마다 300ms 조용할 때까지 읽어 원문을 모으고 reply를 보낸 뒤 hold만큼 연결을 붙잡는다
struct Dest {
    port: u16,
    accepted: Arc<AtomicUsize>,
    got: Arc<Mutex<Vec<Vec<u8>>>>,
}

impl Dest {
    // 받은 연결 수(늦게 오는 연결도 셀 수 있게 잠깐 기다린 뒤)
    fn count(&self) -> usize {
        thread::sleep(Duration::from_millis(400));
        self.accepted.load(Ordering::SeqCst)
    }
    fn requests(&self) -> Vec<Vec<u8>> {
        thread::sleep(Duration::from_millis(400));
        self.got.lock().unwrap().clone()
    }
}

fn dest_with(reply: Vec<u8>, hold: Duration) -> Dest {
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
                thread::sleep(hold);
            });
        }
    });
    Dest { port, accepted, got }
}

fn dest(reply: &str) -> Dest {
    dest_with(reply.as_bytes().to_vec(), Duration::ZERO)
}

const OK: &str = "HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok";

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

// 프록시에 원문을 보내고 응답을 끝까지(최대 4초) 읽는다. 쓰기가 끊겨도 받은 응답은 읽는다
fn send(port: u16, raw: &[u8]) -> String {
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    c.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    let _ = c.write_all(raw);
    String::from_utf8_lossy(&read_all(&mut c)).to_string()
}

fn settle(log: &FlowLog) -> Vec<Flow> {
    thread::sleep(Duration::from_millis(500));
    log.since(0)
}

// 프록시가 만든 오류 응답: 상태, text/plain, nosniff (C31)
fn is_plain(res: &str, code: u16) -> bool {
    let lower = res.to_ascii_lowercase();
    res.starts_with(&format!("HTTP/1.1 {code} "))
        && lower.contains("\r\ncontent-type: text/plain; charset=utf-8\r\n")
        && lower.contains("\r\nx-content-type-options: nosniff\r\n")
}

fn get(d: u16, path: &str) -> String {
    format!("GET http://127.0.0.1:{d}{path} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n")
}

#[test]
fn duplicate_content_length_is_400_never_reaches_destination_and_is_recorded() {
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("POST http://127.0.0.1:{0}/cl2 HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab", d.port).as_bytes());
    assert!(is_plain(&res, 400));
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].method, "POST");
    assert_eq!(flows[0].url, format!("http://127.0.0.1:{}/cl2", d.port));
    assert_eq!(flows[0].error.as_deref(), Some("bad-request"));
}

#[test]
fn content_length_with_transfer_encoding_is_400() {
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("POST http://127.0.0.1:{0}/clte HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n", d.port).as_bytes());
    assert!(is_plain(&res, 400));
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].error.as_deref(), Some("bad-request"));
}

#[test]
fn transfer_encoding_other_than_exactly_chunked_is_400() {
    let p = proxy();
    let d = dest(OK);
    let variants = ["chunked, identity", "xchunked", "identity", "chunked, chunked", "gzip, chunked"];
    for te in variants {
        let res = send(p.port, format!("POST http://127.0.0.1:{0}/te HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nTransfer-Encoding: {te}\r\n\r\n0\r\n\r\n", d.port).as_bytes());
        assert!(is_plain(&res, 400));
    }
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), variants.len());
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("bad-request")));
}

#[test]
fn bare_lf_line_endings_are_400() {
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("GET http://127.0.0.1:{0}/lf HTTP/1.1\nHost: 127.0.0.1:{0}\n\n", d.port).as_bytes());
    assert!(is_plain(&res, 400));
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].error.as_deref(), Some("bad-request"));
}

#[test]
fn unparseable_request_line_is_400_and_still_recorded() {
    // Q11: 해석하지 못한 요청도 기록 1건
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("GET http://127.0.0.1:{0}/a b HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\n\r\n", d.port).as_bytes());
    assert!(is_plain(&res, 400));
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, None);
    assert_eq!(flows[0].error.as_deref(), Some("bad-request"));
}

const CHUNKED_BODY: &str = "5\r\nhello\r\n6;ext=1\r\n-sumun\r\n0\r\nX-Trailer: t\r\n\r\n";

#[test]
fn chunked_upload_is_relayed_byte_for_byte() {
    // F9: chunked 업로드는 막지 않고 받은 바이트 그대로 넘긴다
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("POST http://127.0.0.1:{0}/up HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nTransfer-Encoding: chunked\r\n\r\n{CHUNKED_BODY}", d.port).as_bytes());
    assert!(res.starts_with("HTTP/1.1 200"));
    assert!(res.ends_with("dest-ok"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    let req = String::from_utf8_lossy(&reqs[0]).to_string();
    assert!(req.to_ascii_lowercase().contains("\r\ntransfer-encoding: chunked\r\n"));
    assert!(req.ends_with(&format!("\r\n\r\n{CHUNKED_BODY}")));
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, Some(200));
}

#[test]
fn bytes_after_chunked_body_are_not_relayed_as_a_second_request() {
    // C6: 같은 연결 뒤에 붙인 두 번째 요청은 어디로도 가지 않는다
    let p = proxy();
    let d = dest(OK);
    let other = dest(OK);
    let raw = format!(
        "POST http://127.0.0.1:{0}/up HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nTransfer-Encoding: chunked\r\n\r\n{CHUNKED_BODY}GET http://127.0.0.1:{1}/smuggled HTTP/1.1\r\nHost: 127.0.0.1:{1}\r\n\r\n",
        d.port, other.port
    );
    let res = send(p.port, raw.as_bytes());
    assert!(res.starts_with("HTTP/1.1 200"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    assert!(!String::from_utf8_lossy(&reqs[0]).contains("smuggled"));
    assert_eq!(other.count(), 0);
    assert_eq!(settle(&p.log).len(), 1);
}

#[test]
fn malformed_chunk_sizes_get_400_are_recorded_and_proxy_keeps_working() {
    let p = proxy();
    let d = dest(OK);
    let bad = ["zz\r\nhello\r\n0\r\n\r\n", "fffffffffffffffff1\r\nx\r\n0\r\n\r\n", "5\r\nhelloXX0\r\n\r\n", "-5\r\nhello\r\n0\r\n\r\n"];
    for body in bad {
        let res = send(p.port, format!("POST http://127.0.0.1:{0}/bad HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nTransfer-Encoding: chunked\r\n\r\n{body}", d.port).as_bytes());
        assert!(is_plain(&res, 400));
    }
    let flows = settle(&p.log);
    assert_eq!(flows.len(), bad.len());
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("bad-request")));
    let ok = dest(OK);
    assert!(send(p.port, get(ok.port, "/after").as_bytes()).starts_with("HTTP/1.1 200"));
}

#[test]
fn expect_100_continue_gets_interim_response_before_body() {
    // F9: 클라이언트는 100을 받은 뒤에야 몸을 보낸다
    let p = proxy();
    let d = dest(OK);
    let mut c = TcpStream::connect(("127.0.0.1", p.port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    c.write_all(format!("POST http://127.0.0.1:{0}/exp HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nExpect: 100-continue\r\nContent-Length: 11\r\n\r\n", d.port).as_bytes()).unwrap();
    let mut first = [0u8; 64];
    let n = c.read(&mut first).unwrap_or(0);
    let interim = String::from_utf8_lossy(&first[..n]).to_string();
    assert!(interim.starts_with("HTTP/1.1 100"));
    c.write_all(b"hello-sumun").unwrap();
    c.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    let rest = String::from_utf8_lossy(&read_all(&mut c)).to_string();
    assert!(format!("{interim}{rest}").contains("HTTP/1.1 200"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    let req = String::from_utf8_lossy(&reqs[0]).to_ascii_lowercase();
    assert!(req.ends_with("\r\n\r\nhello-sumun"));
    assert!(!req.contains("\r\nexpect:"));
}

#[test]
fn host_header_is_replaced_by_the_url_authority() {
    // C7: 목적지는 URL의 호스트를 Host로 받는다
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("GET http://127.0.0.1:{}/h HTTP/1.1\r\nHost: evil.example:81\r\n\r\n", d.port).as_bytes());
    assert!(res.starts_with("HTTP/1.1 200"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    let req = String::from_utf8_lossy(&reqs[0]).to_ascii_lowercase();
    assert!(req.contains(&format!("\r\nhost: 127.0.0.1:{}\r\n", d.port)));
    assert!(!req.contains("evil.example"));
    assert_eq!(req.matches("\r\nhost:").count(), 1);
}

#[test]
fn headers_named_in_connection_are_not_forwarded() {
    // C7: Connection에 적힌 헤더도 hop-by-hop
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("GET http://127.0.0.1:{0}/c HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nConnection: X-Secret, close\r\nX-Secret: m-zq7\r\nX-Keep: k-ok\r\n\r\n", d.port).as_bytes());
    assert!(res.starts_with("HTTP/1.1 200"));
    let reqs = d.requests();
    assert_eq!(reqs.len(), 1);
    let req = String::from_utf8_lossy(&reqs[0]).to_ascii_lowercase();
    assert!(req.contains("\r\nx-keep: k-ok\r\n"));
    assert!(!req.contains("x-secret"));
    assert!(!req.contains("m-zq7"));
}

#[test]
fn request_that_already_passed_sumun_is_508_loop() {
    // C4·Q9: Via에 sumun이 있으면 다시 중계하지 않는다
    let p = proxy();
    let d = dest(OK);
    let res = send(p.port, format!("GET http://127.0.0.1:{0}/v HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nVia: 1.1 other, 1.1 sumun\r\n\r\n", d.port).as_bytes());
    assert!(is_plain(&res, 508));
    assert_eq!(d.count(), 0);
    // 긍정 전제: sumun이 아닌 Via는 그대로 중계된다
    let res2 = send(p.port, format!("GET http://127.0.0.1:{0}/v2 HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nVia: 1.1 other\r\n\r\n", d.port).as_bytes());
    assert!(res2.starts_with("HTTP/1.1 200"));
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 2);
    assert_eq!(flows[0].error.as_deref(), Some("loop"));
    assert_eq!(flows[1].status, Some(200));
}

#[test]
fn request_to_the_proxy_itself_is_508_with_one_record_each() {
    // C4: 자기 포트를 목적지로 주면 연결하지 않고 바로 거절 — 요청 하나에 기록 하나
    let p = proxy();
    let targets = [format!("127.0.0.1:{}", p.port), format!("localhost:{}", p.port), format!("[::1]:{}", p.port)];
    for t in &targets {
        let res = send(p.port, format!("GET http://{t}/self HTTP/1.1\r\nHost: {t}\r\n\r\n").as_bytes());
        assert!(is_plain(&res, 508));
    }
    let flows = settle(&p.log);
    assert_eq!(flows.len(), targets.len());
    assert!(flows.iter().all(|f| f.error.as_deref() == Some("loop")));
}

#[test]
fn more_than_100_request_headers_is_431_and_recorded() {
    // Q10·C15: 받는 요청 헤더는 100개까지
    let p = proxy();
    let d = dest(OK);
    let mut raw = format!("GET http://127.0.0.1:{0}/many HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\n", d.port);
    for i in 0..100 {
        raw.push_str(&format!("X-H{i}: v\r\n"));
    }
    raw.push_str("\r\n");
    let res = send(p.port, raw.as_bytes());
    assert!(is_plain(&res, 431));
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].error.as_deref(), Some("headers-too-large"));
}

#[test]
fn request_head_over_64kib_is_431_and_recorded() {
    let p = proxy();
    let d = dest(OK);
    let raw = format!("GET http://127.0.0.1:{0}/big HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\nX-Big: {1}\r\n\r\n", d.port, "a".repeat(70_000));
    let res = send(p.port, raw.as_bytes());
    assert!(is_plain(&res, 431));
    assert_eq!(d.count(), 0);
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].error.as_deref(), Some("headers-too-large"));
}

#[test]
fn response_with_more_than_1000_headers_is_502_and_recorded() {
    // Q10: 목적지 응답 헤더는 1,000개까지
    let p = proxy();
    let mut reply = String::from("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n");
    for i in 0..1000 {
        reply.push_str(&format!("X-R{i}: v\r\n"));
    }
    reply.push_str("\r\nok");
    let d = dest_with(reply.into_bytes(), Duration::ZERO);
    let res = send(p.port, get(d.port, "/resp-many").as_bytes());
    assert!(is_plain(&res, 502));
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, None);
    assert_eq!(flows[0].error.as_deref(), Some("bad-response"));
}

#[test]
fn response_goes_out_with_connection_close_and_exactly_content_length_bytes() {
    // C5: 목적지가 keep-alive와 길이보다 긴 몸을 보내도 클라이언트는 닫힘 표시와 정확한 몸만 받는다.
    // 목적지가 연결을 3초 붙잡아도 길이만큼 보낸 뒤 바로 끝난다
    let p = proxy();
    let d = dest_with(
        b"HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nKeep-Alive: timeout=5\r\nContent-Length: 2\r\n\r\nokHTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nEXTRA".to_vec(),
        Duration::from_secs(3),
    );
    let t = Instant::now();
    let res = send(p.port, get(d.port, "/ka").as_bytes());
    let took = t.elapsed();
    let lower = res.to_ascii_lowercase();
    assert!(res.starts_with("HTTP/1.1 200 OK\r\n"));
    assert!(lower.contains("\r\nconnection: close\r\n"));
    assert!(!lower.contains("keep-alive"));
    assert!(res.ends_with("\r\n\r\nok"));
    assert!(!res.contains("EXTRA"));
    assert!(took < Duration::from_millis(2500));
}

#[test]
fn head_response_ends_without_waiting_for_a_body() {
    let p = proxy();
    let d = dest_with(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n".to_vec(), Duration::from_secs(3));
    let t = Instant::now();
    let res = send(p.port, format!("HEAD http://127.0.0.1:{0}/head HTTP/1.1\r\nHost: 127.0.0.1:{0}\r\n\r\n", d.port).as_bytes());
    assert!(res.starts_with("HTTP/1.1 200"));
    assert!(t.elapsed() < Duration::from_millis(2500));
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, Some(200));
}

#[test]
fn ambiguous_responses_are_502_and_recorded() {
    // C5: CL+TE, 서로 다른 CL 두 개, 요청하지 않은 101
    let p = proxy();
    let replies = [
        "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\nabc",
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nraw",
    ];
    for r in replies {
        let d = dest(r);
        let res = send(p.port, get(d.port, "/amb").as_bytes());
        assert!(is_plain(&res, 502));
    }
    let flows = settle(&p.log);
    assert_eq!(flows.len(), replies.len());
    assert!(flows.iter().all(|f| f.status.is_none() && f.error.as_deref() == Some("bad-response")));
}

#[test]
fn interim_103_is_relayed_and_the_final_status_is_recorded() {
    let p = proxy();
    let d = dest("HTTP/1.1 103 Early Hints\r\nLink: </a.css>; rel=preload\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
    let res = send(p.port, get(d.port, "/hints").as_bytes());
    assert!(res.starts_with("HTTP/1.1 103"));
    assert!(res.contains("\r\n\r\nHTTP/1.1 200 OK\r\n"));
    assert!(res.ends_with("\r\n\r\nok"));
    let flows = settle(&p.log);
    assert_eq!(flows.len(), 1);
    assert_eq!(flows[0].status, Some(200));
}

#[test]
fn every_odd_input_is_recorded_once_and_the_proxy_keeps_serving() {
    // C14·Q11·Q12: 이상한 입력마다 기록 1건, 그 뒤에도 정상 요청 200
    let p = proxy();
    let d = dest(OK);
    let n = d.port;
    let odd: Vec<Vec<u8>> = vec![
        format!("GET http://127.0.0.1:{n}/cl HTTP/1.1\r\nContent-Length: 99999999999999999999\r\n\r\n").into_bytes(),
        format!("POST http://127.0.0.1:{n}/cl HTTP/1.1\r\nContent-Length: +5\r\n\r\nhello").into_bytes(),
        format!("POST http://127.0.0.1:{n}/cl HTTP/1.1\r\nContent-Length: -1\r\n\r\n").into_bytes(),
        format!("GET http://127.0.0.1:{n}/nul HTTP/1.1\r\nX-N: a\0b\r\n\r\n").into_bytes(),
        format!("GET http://127.0.0.1:{n}/fold HTTP/1.1\r\nX-F: a\r\n b\r\n\r\n").into_bytes(),
        b"\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03\r\n\r\n".to_vec(),
    ];
    for raw in &odd {
        let res = send(p.port, raw);
        assert!(res.starts_with("HTTP/1.1 4"));
    }
    let flows = settle(&p.log);
    assert_eq!(flows.len(), odd.len());
    assert!(flows.iter().all(|f| f.error.is_some()));
    assert_eq!(d.count(), 0);
    let ok = dest(OK);
    assert!(send(p.port, get(ok.port, "/still-alive").as_bytes()).starts_with("HTTP/1.1 200"));
}
