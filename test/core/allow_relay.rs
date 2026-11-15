// [CORE-4b] 허용 이름 목록 — 프록시 단위 (core4b-cases.md A1·A3·A8~A15·A28·A31, 결정 M6·M7·M14, L14)
// 해석 결과와 허용 목록은 relay::serve_full에 넘기는 Rust 값으로 주입한다(B14 — 제품 실행 파일에는 주입 입구가 없다).
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io::{self, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use sumun::core::allow::Allow;
use sumun::core::dest::Net;
use sumun::core::flow::{Flow, FlowLog};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_full, Limits};

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
    calls: Arc<AtomicUsize>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn table() -> Vec<(&'static str, Vec<&'static str>)> {
    vec![
        ("rebind.test", vec!["127.0.0.1"]),
        ("myapp.test", vec!["127.0.0.1"]),
        ("a.myapp.test", vec!["127.0.0.1"]),
        ("127.0.0.1.nip.io", vec!["127.0.0.1"]),
        ("nip.io", vec!["127.0.0.1"]),
        ("evilnip.io", vec!["127.0.0.1"]),
        ("other.test", vec!["127.0.0.1"]),
        ("self.test", vec!["127.0.0.1"]),
        ("mixself.test", vec!["10.0.0.1", "127.0.0.1"]),
        ("two.test", vec!["192.0.2.1", "127.0.0.1"]),
        ("zero.test", vec!["0.0.0.0"]),
        ("multi.test", vec!["127.0.0.1", "224.0.0.1"]),
        ("me.test", vec!["127.0.0.1"]),
        ("notme.test", vec!["127.0.0.1"]),
    ]
}

fn proxy(allow_json: &str, own: Vec<&'static str>) -> Proxy {
    let allow = Allow::parse(allow_json.as_bytes()).unwrap_or_default();
    let calls = Arc::new(AtomicUsize::new(0));
    let c2 = calls.clone();
    let t = table();
    let resolve = Arc::new(move |name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        c2.fetch_add(1, Ordering::SeqCst);
        match t.iter().find(|(n, _)| *n == name) {
            Some((_, v)) => Ok(v.iter().map(|a| SocketAddr::new(a.parse().unwrap(), port)).collect()),
            None => Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름")),
        }
    });
    let own: Vec<IpAddr> = own.iter().map(|a| a.parse().unwrap()).collect();
    let net = Net { resolve, own_ips: Arc::new(move || own.clone()) };
    let l = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(5) };
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            let log = Arc::new(FlowLog::new());
            serve_full(b, log.clone(), l, net.clone(), allow.clone());
            return Proxy { port: p, log, calls };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

struct Dest {
    port: u16,
    accepted: Arc<AtomicUsize>,
}

impl Dest {
    fn count(&self) -> usize {
        thread::sleep(Duration::from_millis(300));
        self.accepted.load(Ordering::SeqCst)
    }
}

fn dest() -> Dest {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let a = accepted.clone();
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(mut k) = c else { continue };
            a.fetch_add(1, Ordering::SeqCst);
            thread::spawn(move || {
                k.set_read_timeout(Some(Duration::from_millis(500))).ok();
                let mut buf = [0u8; 4096];
                let _ = k.read(&mut buf);
                k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok").ok();
            });
        }
    });
    Dest { port, accepted }
}

struct Resp {
    status: u16,
    raw: String,
    body: String,
}

fn send(port: u16, raw: &str) -> Resp {
    let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(8))).unwrap();
    let _ = c.write_all(raw.as_bytes());
    let mut out = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                out.extend_from_slice(&buf[..n]);
                if raw.starts_with("CONNECT") && out.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
        }
    }
    let s = String::from_utf8_lossy(&out).to_string();
    let status = s.split(' ').nth(1).and_then(|x| x.parse().ok()).unwrap_or(0);
    let body = s.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    Resp { status, raw: s, body }
}

fn get(port: u16, url: &str) -> Resp {
    send(port, &format!("GET {url} HTTP/1.1\r\nHost: x\r\n\r\n"))
}

fn connect(port: u16, target: &str) -> Resp {
    send(port, &format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n"))
}

fn last(p: &Proxy) -> Option<Flow> {
    thread::sleep(Duration::from_millis(200));
    p.log.since(0).last().cloned()
}

#[test]
fn a28_m14_allowed_name_connects_and_row_is_marked() {
    let p = proxy(r#"{"allow":["rebind.test"]}"#, vec![]);
    let d = dest();
    let r = get(p.port, &format!("http://rebind.test:{}/", d.port));
    assert_eq!(r.status, 200, "허용 이름은 내부 주소여도 연결: {}", r.raw);
    assert_eq!(r.body, "dest-ok");
    let f = last(&p);
    assert_eq!(f.as_ref().map(|f| f.allowed), Some(true), "허용 표시(M14)");
    assert_eq!(f.as_ref().and_then(|f| f.addr.clone()), Some(format!("127.0.0.1:{}", d.port)));
    assert_eq!(f.as_ref().and_then(|f| f.blocked.clone()), None);
    let n0 = p.log.since(0).len();
    let c = connect(p.port, &format!("rebind.test:{}", d.port));
    assert_eq!(c.raw.starts_with("HTTP/1.1 200"), true, "CONNECT도: {}", c.raw);
    let all = p.log.since(0);
    assert_eq!(all.len(), n0 + 1, "CONNECT 하나에 줄 하나");
    assert_eq!(last(&p).map(|f| (f.method, f.allowed)), Some(("CONNECT".to_string(), true)));
    // 긍정 전제: 허용이 아닌 보통 연결은 표시 없음
    assert_eq!(get(p.port, &format!("http://127.0.0.1:{}/", d.port)).status, 200);
    assert_eq!(last(&p).map(|f| f.allowed), Some(false), "IP 글자 연결에는 허용 표시 없음");
}

#[test]
fn a1_a2_a12_a31_unlisted_names_stay_403_with_the_same_body() {
    let p = proxy(r#"{"allow":["*.nip.io","myapp.test"]}"#, vec![]);
    let d = dest();
    // 긍정 전제: 목록의 이름은 통과
    assert_eq!(get(p.port, &format!("http://127.0.0.1.nip.io:{}/", d.port)).status, 200, "전제: *.nip.io");
    assert_eq!(get(p.port, &format!("http://myapp.test:{}/", d.port)).status, 200, "전제: myapp.test");
    let base = d.count();
    let none = proxy(r#"{"allow":[]}"#, vec![]);
    let reference = get(none.port, &format!("http://rebind.test:{}/", d.port));
    assert_eq!(reference.status, 403, "전제: 목록 없는 403");
    for n in ["nip.io", "evilnip.io", "a.myapp.test", "rebind.test", "other.test"] {
        let r = get(p.port, &format!("http://{n}:{}/", d.port));
        assert_eq!(r.status, 403, "{n}: {}", r.raw);
        assert_eq!(r.body, reference.body, "{n}: 거절 본문이 목록 없는 때와 같음");
        assert_eq!(last(&p).and_then(|f| f.error), Some("rebind".to_string()), "{n}");
        assert_eq!(connect(p.port, &format!("{n}:{}", d.port)).status, 403, "CONNECT {n}");
    }
    assert_eq!(d.count(), base + 1, "목록 밖 이름으로 목적지 연결 0(전제 요청 하나만 더해짐)");
}

#[test]
fn a3_request_case_trailing_dot_and_port_are_normalized() {
    let p = proxy(r#"{"allow":["myapp.test"]}"#, vec![]);
    let d = dest();
    for h in ["MyApp.Test", "myapp.test.", "MYAPP.TEST."] {
        assert_eq!(get(p.port, &format!("http://{h}:{}/", d.port)).status, 200, "{h}");
        assert_eq!(connect(p.port, &format!("{h}:{}", d.port)).raw.starts_with("HTTP/1.1 200"), true, "CONNECT {h}");
    }
}

#[test]
fn a9_a10_l14_allowed_names_still_get_loop_508() {
    let p = proxy(r#"{"allow":["self.test","mixself.test","rebind.test"]}"#, vec![]);
    let d = dest();
    assert_eq!(get(p.port, &format!("http://self.test:{}/", d.port)).status, 200, "전제: self.test:D 200");
    for n in ["self.test", "mixself.test"] {
        assert_eq!(get(p.port, &format!("http://{n}:{}/", p.port)).status, 508, "평문 {n}:P");
        assert_eq!(connect(p.port, &format!("{n}:{}", p.port)).status, 508, "CONNECT {n}:P");
        assert_eq!(last(&p).and_then(|f| f.error), Some("loop".to_string()));
    }
    let r = send(p.port, &format!("GET http://rebind.test:{}/ HTTP/1.1\r\nHost: x\r\nVia: 1.1 sumun\r\n\r\n", d.port));
    assert_eq!(r.status, 508, "Via sumun은 허용과 무관하게 508: {}", r.raw);
}

#[test]
fn a11_allowed_names_resolve_once_and_use_the_whole_list() {
    let p = proxy(r#"{"allow":["two.test"]}"#, vec![]);
    let d = dest();
    // 192.0.2.1(문서용, 닿지 않음)이 먼저, 127.0.0.1이 다음 — 목록 전체로 연결해야 붙는다
    let r = get(p.port, &format!("http://two.test:{}/", d.port));
    assert_eq!(r.status, 200, "{}", r.raw);
    assert_eq!(p.calls.load(Ordering::SeqCst), 1, "해석 한 번");
    assert_eq!(last(&p).and_then(|f| f.addr), Some(format!("127.0.0.1:{}", d.port)));
}

#[test]
fn a14_m7_allowed_names_resolving_to_useless_addrs_are_403() {
    let p = proxy(r#"{"allow":["zero.test","multi.test","rebind.test"]}"#, vec![]);
    let d = dest();
    assert_eq!(get(p.port, &format!("http://rebind.test:{}/", d.port)).status, 200, "전제: 허용 이름 200");
    for (n, blocked) in [("zero.test", "0.0.0.0"), ("multi.test", "224.0.0.1")] {
        let r = get(p.port, &format!("http://{n}:{}/", d.port));
        assert_eq!(r.status, 403, "{n}: {}", r.raw);
        assert_eq!(last(&p).and_then(|f| f.blocked), Some(blocked.to_string()), "{n}");
    }
}

#[test]
fn a15_m6_allowed_names_resolving_to_this_pc_are_allowed() {
    let p = proxy(r#"{"allow":["me.test"]}"#, vec!["127.0.0.1"]);
    let d = dest();
    assert_eq!(get(p.port, &format!("http://me.test:{}/", d.port)).status, 200, "허용 이름은 이 PC 주소여도 연결");
    assert_eq!(get(p.port, &format!("http://notme.test:{}/", d.port)).status, 403, "목록 밖은 그대로 403");
}

#[test]
fn a8_a13_other_rules_do_not_change() {
    let p = proxy(r#"{"allow":["*.nip.io","rebind.test"]}"#, vec![]);
    let d = dest();
    assert_eq!(get(p.port, &format!("http://rebind.test:{}/", d.port)).status, 200, "전제");
    let t = Instant::now();
    for h in ["0x7f000001", "2130706433", "0.0.0.0"] {
        assert_eq!(get(p.port, &format!("http://{h}:{}/", d.port)).status, 400, "{h}");
    }
    assert_eq!(t.elapsed() < Duration::from_millis(1500), true, "곧바로 400: {:?}", t.elapsed());
    // Host 헤더가 허용 이름이어도 URL 호스트로 판정
    let r = send(p.port, &format!("GET http://other.test:{}/ HTTP/1.1\r\nHost: rebind.test:{}\r\n\r\n", d.port, d.port));
    assert_eq!(r.status, 403, "Host 헤더로 허용되지 않음: {}", r.raw);
}
