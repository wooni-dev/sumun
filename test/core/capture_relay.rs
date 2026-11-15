// [CORE-5c] 프록시 단위 헤더·본문 담기 — 새 동작
// (core5-cases.md V5·V8·V13·V14·U1·U6·U11, 결정 N5·N6·N12·N17·R2)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io::{self, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use sumun::core::capture::BODY_KEEP;
use sumun::core::dest::Net;
use sumun::core::flow::{Detail, Flow, FlowLog};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_net, Limits};

const MIB: usize = 1024 * 1024;

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0)
}

fn pick(i: u32) -> u16 {
    20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16
}

fn pat(n: usize) -> Vec<u8> {
    (0..n).map(|i| (i.wrapping_mul(31) % 256) as u8).collect()
}

fn chunked(data: &[u8], piece: usize) -> Vec<u8> {
    let mut out = Vec::new();
    for c in data.chunks(piece.max(1)) {
        out.extend_from_slice(format!("{:x};x=1\r\n", c.len()).as_bytes());
        out.extend_from_slice(c);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b"0\r\nT: 1\r\n\r\n");
    out
}

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
}

fn proxy() -> Proxy {
    let resolve = Arc::new(|name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        if name == "rebind.test" {
            return Ok(vec![SocketAddr::new(IpAddr::from([127, 0, 0, 1]), port)]);
        }
        Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름"))
    });
    let net = Net { resolve, own_ips: Arc::new(|| Vec::<IpAddr>::new()) };
    let limits = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(10) };
    for i in 0..200u32 {
        if let Ok(b) = bind_both(pick(i)) {
            let port = b.v4.local_addr().map(|a| a.port()).unwrap_or(0);
            let log = Arc::new(FlowLog::new());
            serve_net(b, log.clone(), limits, net.clone());
            return Proxy { port, log };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

// 요청 머리와 몸(Content-Length 또는 chunked 끝 표시까지의 받은 그대로)을 읽는다
fn read_request(k: &mut TcpStream) -> Option<(String, String, Vec<u8>)> {
    let _ = k.set_read_timeout(Some(Duration::from_secs(10)));
    let mut buf = Vec::new();
    let mut c = [0u8; 64 * 1024];
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        match k.read(&mut c) {
            Ok(n) if n > 0 => buf.extend_from_slice(&c[..n]),
            _ => return None,
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let lower = head.to_ascii_lowercase();
    let path = head.split(' ').nth(1).unwrap_or("").to_string();
    let mut body = buf[head_end..].to_vec();
    if lower.contains("transfer-encoding: chunked") {
        while !body.ends_with(b"0\r\nT: 1\r\n\r\n") && !body.ends_with(b"0\r\n\r\n") {
            match k.read(&mut c) {
                Ok(n) if n > 0 => body.extend_from_slice(&c[..n]),
                _ => break,
            }
        }
    } else {
        let cl = lower.lines().find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
        while body.len() < cl {
            match k.read(&mut c) {
                Ok(n) if n > 0 => body.extend_from_slice(&c[..n]),
                _ => break,
            }
        }
    }
    Some((path, head, body))
}

type Seen = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;

// 목적지: 경로로 응답 모양을 고른다. 받은 요청(경로, 머리, 몸)을 남긴다
fn dest(sse_close: Option<mpsc::Receiver<()>>) -> (u16, Seen) {
    let l = (0..200u32).find_map(|i| TcpListener::bind(("127.0.0.1", pick(i + 1000))).ok()).unwrap_or_else(|| panic!("목적지 포트"));
    let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
    let seen: Seen = Arc::new(Mutex::new(Vec::new()));
    let s2 = seen.clone();
    let sse_close = Arc::new(Mutex::new(sse_close));
    thread::spawn(move || {
        for k in l.incoming().flatten() {
            let s = s2.clone();
            let sse_close = sse_close.clone();
            thread::spawn(move || {
                let mut k = k;
                let Some((path, head, body)) = read_request(&mut k) else { return };
                if let Ok(mut v) = s.lock() {
                    v.push((path.clone(), head, body));
                }
                let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
                let n: usize = parts.get(1).and_then(|x| x.parse().ok()).unwrap_or(0);
                let mut out: Vec<u8> = match parts[0] {
                    "len" => format!("HTTP/1.1 200 OK\r\nContent-Length: {n}\r\n\r\n").into_bytes(),
                    "chunked" => b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n".to_vec(),
                    "close" => b"HTTP/1.1 200 OK\r\n\r\n".to_vec(),
                    "head" => b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n".to_vec(),
                    "nocontent" => b"HTTP/1.1 204 No Content\r\n\r\n".to_vec(),
                    "notmod" => b"HTTP/1.1 304 Not Modified\r\nContent-Length: 9\r\n\r\n".to_vec(),
                    "short" => b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n".to_vec(),
                    "headers" => b"HTTP/1.1 200 OK\r\nSet-Cookie: a=1\r\nX-L1: caf\xE9\r\nSet-Cookie: b=2\r\nContent-Length: 2\r\n\r\nok".to_vec(),
                    "gzip" | "br" => format!("HTTP/1.1 200 OK\r\nContent-Encoding: {}\r\nContent-Length: {n}\r\n\r\n", parts[0]).into_bytes(),
                    "badchunk" => b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\nzz\r\nrest-of-stream".to_vec(),
                    "sse" => b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\ndata: 1\n\n".to_vec(),
                    _ => b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".to_vec(),
                };
                match parts[0] {
                    "len" | "close" | "gzip" | "br" => out.extend_from_slice(&pat(n)),
                    "chunked" => out.extend_from_slice(&chunked(&pat(n), 7000)),
                    "short" => out.extend_from_slice(&pat(500)),
                    _ => {}
                }
                let _ = k.write_all(&out);
                if parts[0] == "sse" {
                    let rx = sse_close.lock().ok().and_then(|mut g| g.take());
                    if let Some(rx) = rx {
                        let _ = rx.recv_timeout(Duration::from_secs(10));
                    }
                }
            });
        }
    });
    (port, seen)
}

// 원문을 보내고 응답 전체를 바이트로(닫힐 때까지)
fn send(port: u16, raw: &[u8]) -> Vec<u8> {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else { return Vec::new() };
    let _ = s.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = s.write_all(raw);
    let mut out = Vec::new();
    let _ = s.read_to_end(&mut out);
    out
}

fn split(resp: &[u8]) -> (String, Vec<u8>) {
    match resp.windows(4).position(|w| w == b"\r\n\r\n") {
        Some(i) => (String::from_utf8_lossy(&resp[..i]).to_string(), resp[i + 4..].to_vec()),
        None => (String::from_utf8_lossy(resp).to_string(), Vec::new()),
    }
}

fn row(p: &Proxy, suffix: &str) -> Option<Flow> {
    let end = Instant::now() + Duration::from_secs(3);
    loop {
        let r = p.log.since(0).into_iter().find(|f| f.url.ends_with(suffix));
        if r.as_ref().is_some_and(|f| f.req_size.is_some() && f.resp_size.is_some()) || Instant::now() > end {
            return r;
        }
        thread::sleep(Duration::from_millis(20));
    }
}

fn detail(p: &Proxy, suffix: &str) -> Option<Detail> {
    row(p, suffix).and_then(|f| p.log.detail(f.id))
}

fn get(d: u16, path: &str) -> Vec<u8> {
    format!("GET http://127.0.0.1:{d}{path} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").into_bytes()
}

// V5: 요청 본문 — Content-Length·chunked 업로드, 목적지는 받은 그대로 전부, 기록은 앞 1MiB(chunked는 푼 데이터)·전체 크기·잘림
#[test]
fn v5_request_bodies_cl_and_chunked_are_relayed_whole_and_kept_up_to_1mib() {
    let p = proxy();
    let (d, seen) = dest(None);
    let sizes = [0usize, 1, 1_048_575, 1_048_576, 1_048_577, 3 * MIB];
    for n in sizes {
        let body = pat(n);
        let mut raw = format!("POST http://127.0.0.1:{d}/up/{n} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\nContent-Length: {n}\r\n\r\n").into_bytes();
        raw.extend_from_slice(&body);
        let (h, _) = split(&send(p.port, &raw));
        assert_eq!(h.starts_with("HTTP/1.1 200"), true, "업로드 {n} 200");
        let got = seen.lock().map(|v| v.iter().find(|x| x.0 == format!("/up/{n}")).map(|x| x.2.clone())).ok().flatten();
        assert_eq!(got.as_deref() == Some(&body[..]), true, "업로드 {n}: 목적지가 받은 몸 = 보낸 몸(U1)");
        let f = row(&p, &format!("/up/{n}"));
        assert_eq!(f.as_ref().map(|f| (f.req_size, f.req_cut)), Some((Some(n as u64), n > BODY_KEEP)), "업로드 {n}: 목록 요약");
        let dt = detail(&p, &format!("/up/{n}"));
        let keep = n.min(BODY_KEEP);
        assert_eq!(dt.as_ref().map(|x| (x.req.kept.len(), x.req.total, x.req.cut, x.req.incomplete)), Some((keep, n as u64, n > BODY_KEEP, false)), "업로드 {n}: 상세");
        assert_eq!(dt.as_ref().is_some_and(|x| x.req.kept == body[..keep]), true, "업로드 {n}: 보관 바이트 = 앞부분");
    }
    let n = 1_048_577;
    let body = pat(n);
    let mut raw = format!("POST http://127.0.0.1:{d}/upc/{n} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\nTransfer-Encoding: chunked\r\n\r\n").into_bytes();
    raw.extend_from_slice(&chunked(&body, 7000));
    let (h, _) = split(&send(p.port, &raw));
    assert_eq!(h.starts_with("HTTP/1.1 200"), true, "chunked 업로드 200");
    let dt = detail(&p, &format!("/upc/{n}"));
    assert_eq!(dt.as_ref().map(|x| (x.req.kept.len(), x.req.total, x.req.cut)), Some((BODY_KEEP, n as u64, true)), "chunked 업로드: 푼 데이터 기준(N6)");
    assert_eq!(dt.as_ref().is_some_and(|x| x.req.kept == body[..BODY_KEEP]), true, "chunked 업로드: 청크 표시 없이 데이터만");
}

// V5: 응답 본문 — Content-Length·chunked·닫힘까지, 클라이언트는 받은 그대로 전부, 기록은 앞 1MiB(chunked는 푼 데이터)
#[test]
fn v5_response_bodies_cl_chunked_close_are_relayed_whole_and_kept_up_to_1mib() {
    let p = proxy();
    let (d, _) = dest(None);
    for kind in ["len", "chunked", "close"] {
        for n in [0usize, 1, 1_048_576, 1_048_577, 3 * MIB] {
            let path = format!("/{kind}/{n}");
            let (h, body) = split(&send(p.port, &get(d, &path)));
            assert_eq!(h.starts_with("HTTP/1.1 200"), true, "{path} 200");
            let want = if kind == "chunked" { chunked(&pat(n), 7000) } else { pat(n) };
            assert_eq!(body == want, true, "{path}: 클라이언트가 받은 몸 = 목적지가 보낸 그대로");
            let f = row(&p, &path);
            assert_eq!(f.as_ref().map(|f| (f.resp_size, f.resp_cut)), Some((Some(n as u64), n > BODY_KEEP)), "{path}: 목록 요약(푼 데이터 기준)");
            let keep = n.min(BODY_KEEP);
            let dt = detail(&p, &path);
            assert_eq!(dt.as_ref().map(|x| (x.resp.kept.len(), x.resp.total, x.resp.cut, x.resp.incomplete, x.resp.unparsed)), Some((keep, n as u64, n > BODY_KEEP, false, false)), "{path}: 상세");
            assert_eq!(dt.as_ref().is_some_and(|x| x.resp.kept == pat(n)[..keep]), true, "{path}: 보관 바이트 = 데이터 앞부분");
        }
    }
}

// U11: HEAD·204·304는 본문 없음(잘림 아님). Content-Length보다 일찍 끊기면 받은 만큼 + 미완
#[test]
fn u11_no_body_responses_and_short_body_is_incomplete() {
    let p = proxy();
    let (d, _) = dest(None);
    let head = format!("HEAD http://127.0.0.1:{d}/head HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").into_bytes();
    let (h, _) = split(&send(p.port, &head));
    assert_eq!(h.starts_with("HTTP/1.1 200"), true, "HEAD 200");
    for path in ["/head", "/nocontent", "/notmod"] {
        if path != "/head" {
            let _ = send(p.port, &get(d, path));
        }
        let dt = detail(&p, path);
        assert_eq!(dt.as_ref().map(|x| (x.resp.kept.len(), x.resp.total, x.resp.cut, x.resp.incomplete)), Some((0, 0, false, false)), "{path}: 본문 없음, 잘림·미완 아님");
    }
    let _ = send(p.port, &get(d, "/short"));
    let dt = detail(&p, "/short");
    assert_eq!(dt.as_ref().map(|x| (x.resp.kept.len(), x.resp.total, x.resp.incomplete)), Some((500, 500, true)), "1000 중 500에서 끊김 → 500·미완");
    assert_eq!(dt.as_ref().is_some_and(|x| x.resp.kept == pat(500)), true);
}

// R2: 목적지로 보내지 않은 요청(리바인딩 403·origin-form 400)은 요청 본문을 담지 않는다. 긍정 전제: 보낸 요청은 담김
#[test]
fn r2_requests_not_sent_to_destination_keep_no_body() {
    let p = proxy();
    let (d, seen) = dest(None);
    let body = "secret-body-r2";
    let rb = format!("POST http://rebind.test:{d}/rb HTTP/1.1\r\nHost: rebind.test:{d}\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    let (h, _) = split(&send(p.port, rb.as_bytes()));
    assert_eq!(h.starts_with("HTTP/1.1 403"), true, "리바인딩 403");
    let og = format!("POST /og HTTP/1.1\r\nHost: a\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    let (h, _) = split(&send(p.port, og.as_bytes()));
    assert_eq!(h.starts_with("HTTP/1.1 400"), true, "origin-form 400");
    let ok = format!("POST http://127.0.0.1:{d}/sent HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    let _ = send(p.port, ok.as_bytes());
    thread::sleep(Duration::from_millis(300));
    let rows = p.log.since(0);
    for suffix in ["/rb", "/og"] {
        let f = rows.iter().find(|f| f.url.ends_with(suffix));
        assert_eq!(f.is_some(), true, "{suffix} 줄 있음");
        let dt = f.and_then(|f| p.log.detail(f.id));
        assert_eq!(dt.as_ref().map_or(0, |x| x.req.kept.len() as u64 + x.req.total), 0, "{suffix}: 요청 본문 담지 않음");
        assert_eq!(f.map(|f| f.req_size), Some(None), "{suffix}: 목록 크기 없음");
    }
    assert_eq!(seen.lock().map(|v| v.iter().filter(|x| x.0 == "/rb").count()).unwrap_or(9), 0, "리바인딩은 목적지 연결 0");
    let dt = detail(&p, "/sent");
    assert_eq!(dt.as_ref().map(|x| x.req.kept.clone()), Some(body.as_bytes().to_vec()), "긍정 전제: 보낸 요청의 본문은 담김");
}

// V8·N17: 요청 헤더는 클라이언트가 보낸 그대로(Proxy-Authorization·같은 이름 두 번·latin1, Via 없음), 응답 헤더는 목적지가 보낸 그대로
#[test]
fn v8_n17_headers_are_recorded_as_sent() {
    let p = proxy();
    let (d, seen) = dest(None);
    let mut raw = format!("GET http://127.0.0.1:{d}/headers HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\nProxy-Authorization: Basic eDp5\r\nCookie: sid=v8mark\r\nX-Dup: 1\r\nX-Dup: 2\r\nX-L1: caf").into_bytes();
    raw.extend_from_slice(b"\xE9\r\n\r\n");
    let (h, _) = split(&send(p.port, &raw));
    assert_eq!(h.starts_with("HTTP/1.1 200"), true);
    let dt = detail(&p, "/headers");
    assert_eq!(dt.is_some(), true, "상세 있음");
    let dt = dt.unwrap_or_default();
    let names: Vec<String> = dt.req_headers.iter().map(|(n, _)| n.clone()).collect();
    assert_eq!(names, vec!["Host", "Proxy-Authorization", "Cookie", "X-Dup", "X-Dup", "X-L1"], "요청 헤더 이름·순서·개수 그대로(Via 없음)");
    assert_eq!(dt.req_headers[1].1, b"Basic eDp5".to_vec(), "Proxy-Authorization 값(N17 — 메모리에만)");
    assert_eq!(dt.req_headers[5].1, b"caf\xE9".to_vec(), "latin1 값 바이트 그대로");
    let resp: Vec<(String, Vec<u8>)> = dt.resp_headers.clone();
    assert_eq!(resp, vec![("Set-Cookie".into(), b"a=1".to_vec()), ("X-L1".into(), b"caf\xE9".to_vec()), ("Set-Cookie".into(), b"b=2".to_vec()), ("Content-Length".into(), b"2".to_vec())], "응답 헤더 그대로");
    // 회귀(C7): 목적지가 받은 헤더에는 Proxy-Authorization이 없고 Via는 1개
    let head = seen.lock().map(|v| v.iter().find(|x| x.0 == "/headers").map(|x| x.1.to_ascii_lowercase())).ok().flatten().unwrap_or_default();
    assert_eq!((head.contains("proxy-authorization"), head.matches("via: 1.1 sumun").count()), (false, 1), "목적지로는 hop-by-hop 없이");
}

// V13·N5·U6: 압축 응답은 바이트 그대로 클라이언트에, 기록도 압축 바이트 그대로, Content-Encoding 그대로
#[test]
fn v13_compressed_bodies_are_kept_as_received() {
    let p = proxy();
    let (d, _) = dest(None);
    for enc in ["gzip", "br"] {
        let path = format!("/{enc}/4096");
        let (h, body) = split(&send(p.port, &get(d, &path)));
        assert_eq!(h.to_ascii_lowercase().contains(&format!("content-encoding: {enc}")), true, "{enc}: Content-Encoding 그대로");
        assert_eq!(body == pat(4096), true, "{enc}: 클라이언트가 받은 바이트 그대로");
        let dt = detail(&p, &path);
        assert_eq!(dt.as_ref().is_some_and(|x| x.resp.kept == pat(4096) && x.resp.total == 4096), true, "{enc}: 기록도 받은 바이트 그대로(풀지 않음)");
    }
}

// V14: 틀린 chunked 응답도 중계는 그대로, 기록에는 해석 못함. SSE는 열린 동안에도 받은 몫이 상세에 쌓임
#[test]
fn v14_bad_chunked_response_is_relayed_and_marked_and_sse_accumulates_while_open() {
    let (tx, rx) = mpsc::channel::<()>();
    let p = proxy();
    let (d, _) = dest(Some(rx));
    let (h, body) = split(&send(p.port, &get(d, "/badchunk")));
    assert_eq!(h.starts_with("HTTP/1.1 200"), true, "틀린 chunked도 200");
    assert_eq!(body, b"3\r\nabc\r\nzz\r\nrest-of-stream".to_vec(), "클라이언트는 받은 그대로");
    let dt = detail(&p, "/badchunk");
    assert_eq!(dt.as_ref().map(|x| (x.resp.unparsed, x.resp.kept.clone())), Some((true, b"abc".to_vec())), "해석 못함 표시, 틀리기 전 데이터");

    let mut c = TcpStream::connect(("127.0.0.1", p.port)).unwrap_or_else(|_| unreachable!());
    let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = c.write_all(&get(d, "/sse"));
    let mut got = Vec::new();
    let mut b = [0u8; 256];
    while !String::from_utf8_lossy(&got).contains("data: 1") {
        match c.read(&mut b) {
            Ok(n) if n > 0 => got.extend_from_slice(&b[..n]),
            _ => break,
        }
    }
    let end = Instant::now() + Duration::from_secs(1);
    let mut open = None;
    while Instant::now() < end {
        open = p.log.since(0).into_iter().find(|f| f.url.ends_with("/sse")).and_then(|f| p.log.detail(f.id)).map(|x| x.resp.kept);
        if open.as_deref() == Some(b"data: 1\n\n") {
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(open, Some(b"data: 1\n\n".to_vec()), "SSE가 열린 동안 받은 몫이 상세에");
    let _ = tx.send(());
}
