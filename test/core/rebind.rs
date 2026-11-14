// [CORE-4] 리바인딩 차단·localhost·실제 연결 주소 — 프록시 단위 새 동작
// (core4-cases.md B1·B2·B3·B4·B5·B9·B10·B11·B16·B17·B18·B19·B20·B21·B22, 결정 L1·L4·L8·L9·L10·L11·L12·L13)
// 해석 결과는 serve_net에 넘기는 해석기로 주입한다(B14 — 제품 실행 파일에는 주입 입구가 없다).
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io::{self, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use sumun::core::dest::Net;
use sumun::core::flow::{Flow, FlowLog};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_net, Limits};

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
    calls: Arc<AtomicUsize>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn limits() -> Limits {
    Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(5) }
}

type Table = Vec<(&'static str, Vec<&'static str>)>;

// 이름표 해석기(부른 횟수를 셈). "slow.test"는 60초 동안 돌아오지 않는다. "flip.test"는 처음만 공개, 그 뒤 127.0.0.1
fn proxy_net(table: Table, own: Vec<&'static str>) -> Proxy {
    let calls = Arc::new(AtomicUsize::new(0));
    let c2 = calls.clone();
    let resolve = Arc::new(move |name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        let n = c2.fetch_add(1, Ordering::SeqCst);
        if name == "slow.test" {
            thread::sleep(Duration::from_secs(60));
        }
        if name == "flip.test" {
            let a = if n == 0 { "203.0.113.5" } else { "127.0.0.1" };
            return Ok(vec![SocketAddr::new(a.parse().unwrap(), port)]);
        }
        match table.iter().find(|(t, _)| *t == name) {
            Some((_, v)) => Ok(v.iter().map(|a| SocketAddr::new(a.parse().unwrap(), port)).collect()),
            None => Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름")),
        }
    });
    let own: Vec<IpAddr> = own.iter().map(|a| a.parse().unwrap()).collect();
    let net = Net { resolve, own_ips: Arc::new(move || own.clone()) };
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            let log = Arc::new(FlowLog::new());
            serve_net(b, log.clone(), limits(), net.clone());
            return Proxy { port: p, log, calls };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn table() -> Table {
    vec![
        ("rebind.test", vec!["127.0.0.1"]),
        ("x.rebind.test", vec!["127.0.0.1"]),
        ("lan.test", vec!["10.0.0.1"]),
        ("meta.test", vec!["169.254.169.254"]),
        ("mapped.test", vec!["::ffff:127.0.0.1"]),
        ("link.test", vec!["fe80::1"]),
        ("mixed.test", vec!["203.0.113.5", "127.0.0.1"]),
        ("mine.test", vec!["203.0.113.9"]),
        ("public.test", vec!["203.0.113.10"]),
        ("app.localhost", vec!["203.0.113.5"]),
    ]
}

fn proxy() -> Proxy {
    proxy_net(table(), vec!["203.0.113.9"])
}

// 목적지: 연결 수를 세고, 받은 Host를 모아 두고, 200 + tag로 답한다
struct Dest {
    port: u16,
    accepted: Arc<AtomicUsize>,
    hosts: Arc<Mutex<Vec<String>>>,
}

impl Dest {
    fn count(&self) -> usize {
        thread::sleep(Duration::from_millis(300));
        self.accepted.load(Ordering::SeqCst)
    }
}

fn dest_on(l: TcpListener, tag: &'static str) -> Dest {
    let port = l.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let hosts = Arc::new(Mutex::new(Vec::new()));
    let (a, h) = (accepted.clone(), hosts.clone());
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(mut k) = c else { continue };
            a.fetch_add(1, Ordering::SeqCst);
            let h = h.clone();
            thread::spawn(move || {
                k.set_read_timeout(Some(Duration::from_millis(500))).ok();
                let mut buf = [0u8; 4096];
                let n = k.read(&mut buf).unwrap_or(0);
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                if let Some(line) = text.lines().find(|l| l.to_ascii_lowercase().starts_with("host:")) {
                    h.lock().unwrap().push(line[5..].trim().to_string());
                }
                let r = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{tag}", tag.len());
                k.write_all(r.as_bytes()).ok();
            });
        }
    });
    Dest { port, accepted, hosts }
}

fn dest4() -> Dest {
    dest_on(TcpListener::bind("127.0.0.1:0").unwrap(), "dest-ok")
}

fn dest6() -> Dest {
    dest_on(TcpListener::bind("[::1]:0").unwrap(), "dest-v6")
}

// 127.0.0.1:D와 [::1]:D에 서로 다른 서버
fn dest_both() -> (Dest, Dest) {
    for _ in 0..50 {
        let a = TcpListener::bind("127.0.0.1:0").unwrap();
        let p = a.local_addr().unwrap().port();
        if let Ok(b) = TcpListener::bind(("::1", p)) {
            return (dest_on(a, "dest-v4"), dest_on(b, "dest-v6"));
        }
    }
    panic!("같은 포트를 두 주소에 열지 못함");
}

struct Resp {
    status: u16,
    raw: String,
    body: String,
    ms: u128,
}

// 프록시에 raw 요청을 쓰고 응답을 끝까지 읽는다
fn send(port: u16, raw: &str) -> Resp {
    let t = Instant::now();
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
                // CONNECT 200이면 터널이 열린 채라 머리까지만
                if raw.starts_with("CONNECT") && out.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
        }
    }
    let raw_s = String::from_utf8_lossy(&out).to_string();
    let status = raw_s.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let body = raw_s.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    Resp { status, raw: raw_s, body, ms: t.elapsed().as_millis() }
}

fn get(port: u16, url: &str) -> Resp {
    send(port, &format!("GET {url} HTTP/1.1\r\nHost: x\r\n\r\n"))
}

fn connect(port: u16, target: &str) -> Resp {
    send(port, &format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n"))
}

fn flows(p: &Proxy) -> Vec<Flow> {
    thread::sleep(Duration::from_millis(200));
    p.log.since(0)
}

fn last(p: &Proxy) -> Flow {
    flows(p).last().cloned().expect("기록 1건 이상")
}

#[test]
fn b1_l1_b18_b22_plain_rebind_is_403_fixed_body_no_dest_conn_blocked_addr_logged() {
    let p = proxy();
    let d = dest4();
    // 긍정 전제: 같은 목적지를 IP 글자로 부르면 200·연결 1
    let ok = get(p.port, &format!("http://127.0.0.1:{}/", d.port));
    assert_eq!(ok.status, 200, "전제: 127.0.0.1:D 200 — {}", ok.raw);
    assert_eq!(d.count(), 1);
    let r = get(p.port, &format!("http://rebind.test:{}/", d.port));
    assert_eq!(r.status, 403, "리바인딩은 403: {}", r.raw);
    assert_eq!(d.count(), 1, "목적지 연결이 늘지 않음");
    assert_eq!(r.raw.contains("Content-Type: text/plain") && r.raw.contains("X-Content-Type-Options: nosniff"), true, "고정 문구 응답: {}", r.raw);
    assert_eq!(r.body.contains("rebind.test") || r.body.contains("127.0.0.1"), false, "본문에 이름·주소 없음: {}", r.body);
    let r2 = get(p.port, &format!("http://x.rebind.test:{}/%3Csvg%3E", d.port));
    assert_eq!(r2.status, 403);
    assert_eq!(r.body, r2.body, "거절 본문은 이름과 관계없이 같음(B22)");
    let f = last(&p);
    assert_eq!(f.error.as_deref(), Some("rebind"));
    assert_eq!(f.status, None);
    assert_eq!(f.blocked.as_deref(), Some("127.0.0.1"), "막힌 주소 기록(L11)");
    assert_eq!(f.addr, None, "연결하지 않았으니 연결 주소 없음");
}

#[test]
fn b2_connect_rebind_is_403_one_row() {
    let p = proxy();
    let d = dest4();
    let ok = connect(p.port, &format!("127.0.0.1:{}", d.port));
    assert_eq!(ok.raw.starts_with("HTTP/1.1 200"), true, "전제: CONNECT 127.0.0.1:D 200 — {}", ok.raw);
    let n0 = flows(&p).len();
    let before = d.count();
    let r = connect(p.port, &format!("rebind.test:{}", d.port));
    assert_eq!(r.status, 403, "CONNECT 리바인딩 403: {}", r.raw);
    assert_eq!(d.count(), before, "목적지 연결 0");
    let all = flows(&p);
    assert_eq!(all.len(), n0 + 1, "CONNECT 하나에 줄 하나");
    let f = all.last().unwrap();
    assert_eq!(f.method, "CONNECT");
    assert_eq!(f.error.as_deref(), Some("rebind"));
    assert_eq!(f.blocked.as_deref(), Some("127.0.0.1"));
}

#[test]
fn b3_b4_b21_internal_mixed_and_own_addrs_are_403() {
    let p = proxy();
    for (name, blocked) in [
        ("lan.test", "10.0.0.1"),
        ("meta.test", "169.254.169.254"),
        ("mapped.test", "::ffff:127.0.0.1"),
        ("link.test", "fe80::1"),
        ("mixed.test", "127.0.0.1"),
        ("mine.test", "203.0.113.9"),
    ] {
        let r = get(p.port, &format!("http://{name}:8080/"));
        assert_eq!(r.status, 403, "{name}: {}", r.raw);
        assert_eq!(r.ms < 1000, true, "{name}: 연결을 시도하지 않고 곧바로({}ms)", r.ms);
        assert_eq!(last(&p).blocked.as_deref(), Some(blocked), "{name}");
        let c = connect(p.port, &format!("{name}:8080"));
        assert_eq!(c.status, 403, "CONNECT {name}: {}", c.raw);
    }
    // 긍정 전제: 공개 주소만이면 리바인딩이 아니다(연결 실패 502)
    let r = get(p.port, "http://public.test:8080/");
    assert_eq!(r.status, 502, "public.test: {}", r.raw);
    assert_eq!(last(&p).error.as_deref(), Some("unreachable"));
}

#[test]
fn b5_resolver_once_per_request() {
    let p = proxy();
    let d = dest4();
    let r = get(p.port, &format!("http://flip.test:{}/", d.port));
    assert_eq!(p.calls.load(Ordering::SeqCst), 1, "해석기 한 번(주입이 실제로 쓰였다는 전제 포함)");
    assert_eq!(d.count(), 0, "두 번째 해석(127.0.0.1)으로 연결하지 않음");
    assert_ne!(r.status, 200);
    let c = connect(p.port, &format!("flip.test:{}", d.port));
    assert_eq!(p.calls.load(Ordering::SeqCst), 2, "CONNECT도 한 번");
    assert_ne!(c.status, 200);
    assert_eq!(d.count(), 0);
}

#[test]
fn b9_b16_localhost_goes_to_loopback_without_resolver_and_logs_addr() {
    let p = proxy();
    let d = dest4();
    for h in ["app.localhost", "a.b.localhost", "APP.LOCALHOST", "app.localhost.", "localhost", "LOCALHOST."] {
        let r = get(p.port, &format!("http://{h}:{}/dev", d.port));
        assert_eq!(r.status, 200, "{h}: {}", r.raw);
        assert_eq!(r.body, "dest-ok", "{h}");
        assert_eq!(last(&p).addr.as_deref(), Some(format!("127.0.0.1:{}", d.port).as_str()), "{h}: 실제 연결 주소");
    }
    assert_eq!(d.hosts.lock().unwrap()[0], format!("app.localhost:{}", d.port), "목적지가 받은 Host는 URL 그대로");
    let c = connect(p.port, &format!("app.localhost:{}", d.port));
    assert_eq!(c.raw.starts_with("HTTP/1.1 200"), true, "CONNECT app.localhost: {}", c.raw);
    assert_eq!(last(&p).addr.as_deref(), Some(format!("127.0.0.1:{}", d.port).as_str()), "CONNECT 줄에도 연결 주소");
    assert_eq!(p.calls.load(Ordering::SeqCst), 0, "해석기 호출 0(app.localhost를 공개 주소로 답하게 해 두었음)");
}

#[test]
fn b16_v6_only_dest_logged_with_brackets() {
    let p = proxy();
    let d = dest6();
    let r = get(p.port, &format!("http://localhost:{}/", d.port));
    assert_eq!(r.status, 200, "{}", r.raw);
    assert_eq!(r.body, "dest-v6");
    assert_eq!(last(&p).addr.as_deref(), Some(format!("[::1]:{}", d.port).as_str()));
    let r = get(p.port, &format!("http://[::1]:{}/", d.port));
    assert_eq!(r.status, 200, "IP 글자 [::1]: {}", r.raw);
    assert_eq!(last(&p).addr.as_deref(), Some(format!("[::1]:{}", d.port).as_str()));
}

#[test]
fn b10_localhost_names_to_own_port_are_508() {
    let p = proxy();
    let d = dest4();
    assert_eq!(get(p.port, &format!("http://app.localhost:{}/", d.port)).status, 200, "전제: app.localhost:D 200");
    for h in ["app.localhost", "APP.LOCALHOST.", "localhost"] {
        assert_eq!(get(p.port, &format!("http://{h}:{}/", p.port)).status, 508, "평문 {h}:P");
        assert_eq!(connect(p.port, &format!("{h}:{}", p.port)).status, 508, "CONNECT {h}:P");
    }
}

#[test]
fn b11_decision_uses_url_host_only() {
    let p = proxy();
    let d = dest4();
    let r = send(p.port, &format!("GET http://rebind.test:{}/ HTTP/1.1\r\nHost: localhost:{}\r\n\r\n", d.port, d.port));
    assert_eq!(r.status, 403, "Host 헤더가 localhost여도: {}", r.raw);
    let r = send(p.port, &format!("GET http://localhost:{}/ HTTP/1.1\r\nHost: rebind.test:{}\r\n\r\n", d.port, d.port));
    assert_eq!(r.status, 200, "Host 헤더가 rebind.test여도: {}", r.raw);
    assert_eq!(d.hosts.lock().unwrap().last().unwrap(), &format!("localhost:{}", d.port));
}

#[test]
fn b17_l8_localhost_is_fast_either_side_and_v6_when_both() {
    let p = proxy();
    let v4 = dest4();
    let v6 = dest6();
    // 기준선: IP 글자로 직접
    let base = get(p.port, &format!("http://127.0.0.1:{}/", v4.port)).ms;
    for _ in 0..3 {
        let r = get(p.port, &format!("http://localhost:{}/", v4.port));
        assert_eq!(r.status, 200);
        assert_eq!(r.ms < base + 1000, true, "127.0.0.1에만 열린 서버: {}ms(기준 {base}ms)", r.ms);
        let r = get(p.port, &format!("http://localhost:{}/", v6.port));
        assert_eq!(r.status, 200);
        assert_eq!(r.ms < base + 1000, true, "::1에만 열린 서버: {}ms(기준 {base}ms)", r.ms);
    }
    let (a, b) = dest_both();
    // 긍정 전제: 두 서버가 서로 다른 표식
    assert_eq!(get(p.port, &format!("http://127.0.0.1:{}/", a.port)).body, "dest-v4");
    assert_eq!(get(p.port, &format!("http://[::1]:{}/", b.port)).body, "dest-v6");
    for _ in 0..5 {
        let r = get(p.port, &format!("http://localhost:{}/", a.port));
        assert_eq!(r.body, "dest-v6", "둘 다 열려 있으면 늘 ::1");
        assert_eq!(last(&p).addr.as_deref(), Some(format!("[::1]:{}", a.port).as_str()));
    }
}

#[test]
fn b19_l9_numeric_looking_names_are_400_at_once() {
    let p = proxy();
    let d = dest4();
    assert_eq!(get(p.port, &format!("http://127.0.0.1:{}/", d.port)).status, 200, "전제");
    for h in ["0x7f000001", "2130706433", "0", "0x7f.1", "127.1"] {
        let r = get(p.port, &format!("http://{h}:{}/", d.port));
        assert_eq!(r.status, 400, "평문 {h}: {}", r.raw);
        assert_eq!(r.ms < 500, true, "평문 {h}: {}ms", r.ms);
        assert_eq!(last(&p).error.as_deref(), Some("bad-request"));
        let c = connect(p.port, &format!("{h}:{}", d.port));
        assert_eq!(c.status, 400, "CONNECT {h}: {}", c.raw);
        assert_eq!(c.ms < 500, true, "CONNECT {h}: {}ms", c.ms);
    }
    assert_eq!(p.calls.load(Ordering::SeqCst), 0, "해석기 호출 0");
    assert_eq!(d.count(), 1, "목적지 연결은 전제 요청 하나뿐");
}

#[test]
fn l12_l13_useless_ips_and_odd_host_text_are_400() {
    let p = proxy();
    let d6 = dest6();
    assert_eq!(get(p.port, &format!("http://[::1]:{}/", d6.port)).status, 200, "전제: 괄호 [::1]");
    for url in [
        "http://0.0.0.0:8080/".to_string(),
        "http://[::]:8080/".to_string(),
        "http://224.0.0.1:8080/".to_string(),
        "http://255.255.255.255:8080/".to_string(),
        format!("http://::1:{}/", d6.port),
        format!("http://[::1%251]:{}/", d6.port),
        "http://lv%68.me:8080/".to_string(),
        "http://lvh.me\\:8080/".to_string(),
    ] {
        let r = get(p.port, &url);
        assert_eq!(r.status, 400, "{url}: {}", r.raw);
        assert_eq!(r.ms < 500, true, "{url}: {}ms", r.ms);
    }
    assert_eq!(d6.count(), 1, "목적지 연결은 전제 요청 하나뿐");
}

#[test]
fn b20_l10_stuck_resolve_is_502_within_connect_total() {
    let p = proxy();
    let d = dest4();
    let t = Instant::now();
    let r = get(p.port, "http://slow.test:8080/");
    let took = t.elapsed();
    assert_eq!(p.calls.load(Ordering::SeqCst) >= 1, true, "전제: 주입 해석기가 불림");
    assert_eq!(r.status, 502, "{}", r.raw);
    assert_eq!(took < Duration::from_millis(3500), true, "연결 합계 2초 + 여유: {took:?}");
    assert_eq!(last(&p).error.as_deref(), Some("unreachable"));
    // 그 뒤에도 정상 요청
    assert_eq!(get(p.port, &format!("http://127.0.0.1:{}/", d.port)).status, 200);
}
