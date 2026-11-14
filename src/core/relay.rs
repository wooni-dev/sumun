//! [CORE-1·CORE-2] 평문 HTTP 프록시 중계: absolute-form 요청 하나를 목적지에 보내고 응답을 돌려주며 기록한다.
//! - 연결 하나에 요청 하나: 목적지에도 클라이언트에도 `Connection: close`. 응답이 다음 요청으로 섞일 길이 없다(C5·C6).
//! - 목적지에는 origin-form, Host는 URL의 호스트[:포트](C7), `Via: 1.1 sumun`(Q9). hop-by-hop과 Connection에 적힌 헤더는 뺀다(C7).
//! - 엄격한 해석은 http1.rs(C6·C15·Q10). 루프는 Via의 sumun 표시나 자기 포트로 풀리는 목적지로 판정해 508(C4).
//! - 프록시가 만드는 오류 응답은 고정 문구 text/plain·nosniff — 입력을 되돌려 보내지 않는다(C31).
//! - 기록에는 상태 코드만 둔다(W2-b). 거절·실패도 이유 코드와 함께 기록한다(Q11).
//! - 연결마다 guard::isolate로 감싼다: 패닉이 나도 그 연결만 닫고 기록 internal(Q12).
//! CONNECT는 CORE-3(지금은 400).
use std::io::{Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use super::flow::FlowLog;
use super::guard;
use super::http1::{self, CopyErr, Headers, Parsed, ReqBody, ReqHead, RespBody};
use super::listen::Bound;

const IO_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const HOP_BY_HOP: [&str; 8] = ["connection", "proxy-connection", "keep-alive", "proxy-authorization", "proxy-authenticate", "te", "upgrade", "trailer"];

// [CORE-3] stub
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Limits {
    pub max_conns: usize,
    pub head_total: Duration,
    pub connect_total: Duration,
    pub response_head: Duration,
}
pub fn serve_with(bound: Bound, log: Arc<FlowLog>, _limits: Limits) {
    serve(bound, log)
}
pub fn tune(_s: &TcpStream) {}

/// 두 리스너에서 받기 시작한다(연결마다 스레드). 바로 돌아온다.
pub fn serve(bound: Bound, log: Arc<FlowLog>) {
    let own_port = bound.v4.local_addr().map(|a| a.port()).unwrap_or(0);
    for l in [bound.v4, bound.v6] {
        let log = log.clone();
        thread::spawn(move || accept_loop(l, log, own_port));
    }
}

fn accept_loop(l: TcpListener, log: Arc<FlowLog>, own_port: u16) {
    for conn in l.incoming() {
        let Ok(client) = conn else { continue };
        let log = log.clone();
        thread::spawn(move || {
            if guard::isolate(|| handle(client, &log, own_port)).is_err() {
                log.push("", "", None, Some("internal"));
            }
        });
    }
}

fn plain(code: u16, reason: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

// 고정 오류 응답을 보내고, 클라이언트가 보내던 나머지를 잠깐 버린다 — 읽지 않은 채 닫으면 RST로 응답이 사라질 수 있다
fn reject(client: &mut TcpStream, code: u16, reason: &str, body: &str) {
    let _ = client.write_all(&plain(code, reason, body));
    let _ = client.shutdown(Shutdown::Write);
    let _ = client.set_read_timeout(Some(Duration::from_millis(500)));
    let mut sink = [0u8; 16 * 1024];
    let mut left = 1024 * 1024;
    while left > 0 {
        match client.read(&mut sink) {
            Ok(0) | Err(_) => break,
            Ok(n) => left -= n.min(left),
        }
    }
}

const BAD_REQUEST: (u16, &str, &str) = (400, "Bad Request", "sumun: 요청을 해석할 수 없습니다\n");
const NOT_ABSOLUTE: (u16, &str, &str) = (400, "Bad Request", "sumun: 프록시 요청은 http://로 시작하는 전체 주소여야 합니다\n");
const TOO_LARGE: (u16, &str, &str) = (431, "Request Header Fields Too Large", "sumun: 요청 헤더가 너무 큽니다\n");
const EXPECTATION: (u16, &str, &str) = (417, "Expectation Failed", "sumun: 이 Expect 값은 지원하지 않습니다\n");
const LOOP: (u16, &str, &str) = (508, "Loop Detected", "sumun: 프록시가 자기 자신에게 보내는 요청입니다\n");
const UNREACHABLE: (u16, &str, &str) = (502, "Bad Gateway", "sumun: 목적지에 연결하지 못했습니다\n");
const BAD_RESPONSE: (u16, &str, &str) = (502, "Bad Gateway", "sumun: 목적지 응답을 해석할 수 없습니다\n");

enum ReadHead {
    Ok(ReqHead, Vec<u8>),
    TooLarge,
    Bad,
    Closed,
}

fn read_head(client: &mut TcpStream) -> ReadHead {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match client.read(&mut chunk) {
            Ok(0) | Err(_) if buf.is_empty() => return ReadHead::Closed,
            Ok(0) | Err(_) => return ReadHead::Bad,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
        match http1::parse_request(&buf) {
            Parsed::Complete(h) => return ReadHead::Ok(h, buf),
            Parsed::Partial => continue,
            Parsed::TooLarge => return ReadHead::TooLarge,
            Parsed::Bad => return ReadHead::Bad,
        }
    }
}

struct Target {
    host: String,
    port: u16,
    /// URL에 적힌 그대로의 호스트[:포트] — 목적지에 Host로 보낸다
    authority: String,
    path: String,
}

/// `http://host[:port]/path?query` → Target. 그 밖의 모양은 None
fn split_absolute(target: &str) -> Option<Target> {
    let rest = target.get(..7).filter(|s| s.eq_ignore_ascii_case("http://")).map(|_| &target[7..])?;
    let end = rest.find(['/', '?']).unwrap_or(rest.len());
    let (authority, path) = rest.split_at(end);
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    let (host, port) = if let Some(v6) = authority.strip_prefix('[') {
        let close = v6.find(']')?;
        let after = &v6[close + 1..];
        let port = match after.strip_prefix(':') {
            Some(p) => p.parse::<u16>().ok()?,
            None if after.is_empty() => 80,
            None => return None,
        };
        (v6[..close].to_string(), port)
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse::<u16>().ok()?),
            None => (authority.to_string(), 80),
        }
    };
    if host.is_empty() || port == 0 {
        return None;
    }
    let path = if path.is_empty() {
        "/".to_string()
    } else if path.starts_with('?') {
        format!("/{path}")
    } else {
        path.to_string()
    };
    Some(Target { host, port, authority: authority.to_string(), path })
}

// Connection 헤더에 적힌 이름들(소문자)
fn connection_listed(headers: &Headers) -> Vec<String> {
    http1::values(headers, "connection")
        .iter()
        .flat_map(|v| String::from_utf8_lossy(v).split(',').map(|s| s.trim().to_ascii_lowercase()).collect::<Vec<_>>())
        .filter(|s| !s.is_empty())
        .collect()
}

// 넘길 헤더만 "이름: 값\r\n"으로 (hop-by-hop, Connection에 적힌 것, skip에 든 것 제외)
fn forwardable(headers: &Headers, skip: &[&str]) -> Vec<u8> {
    let listed = connection_listed(headers);
    let mut out = Vec::new();
    for (name, value) in headers {
        let lower = name.to_ascii_lowercase();
        if HOP_BY_HOP.contains(&lower.as_str()) || skip.contains(&lower.as_str()) || listed.contains(&lower) {
            continue;
        }
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(b": ");
        out.extend_from_slice(value);
        out.extend_from_slice(b"\r\n");
    }
    out
}

// Via 값 중 받은 쪽 이름이 sumun인 것이 있으면 이미 이 프록시를 지난 요청(C4)
fn passed_sumun(headers: &Headers) -> bool {
    http1::values(headers, "via").iter().any(|v| {
        String::from_utf8_lossy(v).split(',').any(|part| part.split_whitespace().nth(1).is_some_and(|by| by.eq_ignore_ascii_case("sumun")))
    })
}

fn is_self(a: &SocketAddr, own_port: u16) -> bool {
    let ip: IpAddr = a.ip().to_canonical();
    a.port() == own_port && (ip.is_loopback() || ip.is_unspecified())
}

fn handle(mut client: TcpStream, log: &FlowLog, own_port: u16) {
    let _ = client.set_read_timeout(Some(IO_TIMEOUT));
    let _ = client.set_write_timeout(Some(IO_TIMEOUT));
    let (head, buf) = match read_head(&mut client) {
        ReadHead::Ok(h, b) => (h, b),
        ReadHead::TooLarge => {
            log.push("", "", None, Some("headers-too-large"));
            let (c, r, b) = TOO_LARGE;
            return reject(&mut client, c, r, b);
        }
        ReadHead::Bad => {
            log.push("", "", None, Some("bad-request"));
            let (c, r, b) = BAD_REQUEST;
            return reject(&mut client, c, r, b);
        }
        ReadHead::Closed => return,
    };
    let fail = |client: &mut TcpStream, why: &str, (c, r, b): (u16, &str, &str)| {
        log.push(&head.method, &head.target, None, Some(why));
        reject(client, c, r, b);
    };

    if head.bare_lf {
        return fail(&mut client, "bad-request", BAD_REQUEST);
    }
    let Some(t) = split_absolute(&head.target) else {
        return fail(&mut client, "bad-request", NOT_ABSOLUTE);
    };
    let Ok(body) = http1::request_body(&head.headers) else {
        return fail(&mut client, "bad-request", BAD_REQUEST);
    };
    let expect = http1::values(&head.headers, "expect");
    let need_continue = match expect.as_slice() {
        [] => false,
        [v] if String::from_utf8_lossy(v).trim().eq_ignore_ascii_case("100-continue") => body != ReqBody::Length(0),
        _ => return fail(&mut client, "bad-request", EXPECTATION),
    };
    if passed_sumun(&head.headers) {
        return fail(&mut client, "loop", LOOP);
    }
    let addrs: Vec<SocketAddr> = (t.host.as_str(), t.port).to_socket_addrs().map(|a| a.collect()).unwrap_or_default();
    if addrs.iter().any(|a| is_self(a, own_port)) {
        return fail(&mut client, "loop", LOOP);
    }
    let Some(mut upstream) = addrs.iter().find_map(|a| TcpStream::connect_timeout(a, CONNECT_TIMEOUT).ok()) else {
        return fail(&mut client, "unreachable", UNREACHABLE);
    };
    let _ = upstream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = upstream.set_write_timeout(Some(IO_TIMEOUT));

    // 목적지로 보낼 머리
    let mut out = format!("{} {} HTTP/1.1\r\nHost: {}\r\n", head.method, t.path, t.authority).into_bytes();
    out.extend_from_slice(&forwardable(&head.headers, &["host", "expect"]));
    out.extend_from_slice(b"Via: 1.1 sumun\r\nConnection: close\r\n\r\n");
    if upstream.write_all(&out).is_err() {
        return fail(&mut client, "unreachable", UNREACHABLE);
    }
    if need_continue && client.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").is_err() {
        return;
    }

    // 몸: 머리와 함께 이미 읽은 몫 + 나머지
    let already = &buf[head.len..];
    let sent = match body {
        ReqBody::Length(n) => {
            let first = already.len().min(usize::try_from(n).unwrap_or(usize::MAX));
            if upstream.write_all(&already[..first]).is_ok() && copy_exact(&mut client, &mut upstream, n - first as u64) {
                Ok(())
            } else {
                Err(CopyErr::Io)
            }
        }
        ReqBody::Chunked => http1::copy_chunked(already, &mut client, &mut upstream),
    };
    match sent {
        Ok(()) => {}
        Err(CopyErr::Bad) => return fail(&mut client, "bad-request", BAD_REQUEST),
        Err(CopyErr::Io) => return fail(&mut client, "unreachable", UNREACHABLE),
    }

    relay_response(&mut client, &mut upstream, &head, log);
}

fn relay_response(client: &mut TcpStream, upstream: &mut TcpStream, head: &ReqHead, log: &FlowLog) {
    let bad = |client: &mut TcpStream| {
        log.push(&head.method, &head.target, None, Some("bad-response"));
        let (c, r, b) = BAD_RESPONSE;
        reject(client, c, r, b);
    };
    let mut rbuf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let res = match http1::parse_response(&rbuf) {
            Parsed::Complete(r) => r,
            Parsed::Partial => match upstream.read(&mut chunk) {
                Ok(0) | Err(_) => return bad(client),
                Ok(n) => {
                    rbuf.extend_from_slice(&chunk[..n]);
                    continue;
                }
            },
            Parsed::TooLarge | Parsed::Bad => return bad(client),
        };
        // 요청하지 않은 101(Upgrade는 넘기지 않았다)
        if res.code == 101 {
            return bad(client);
        }
        let mut out = res.status_line.clone();
        out.extend_from_slice(b"\r\n");
        out.extend_from_slice(&forwardable(&res.headers, &[]));
        if (100..200).contains(&res.code) {
            // 중간 응답은 그대로 넘기고 다음 머리를 읽는다
            out.extend_from_slice(b"\r\n");
            if client.write_all(&out).is_err() {
                return;
            }
            rbuf.drain(..res.len);
            continue;
        }
        let Ok(framing) = http1::response_body(res.code, head.method.eq_ignore_ascii_case("HEAD"), &res.headers) else {
            return bad(client);
        };
        out.extend_from_slice(b"Connection: close\r\n\r\n");
        let pre = &rbuf[res.len..];
        let _ = match framing {
            RespBody::None => client.write_all(&out).is_ok(),
            RespBody::Length(n) => {
                let first = pre.len().min(usize::try_from(n).unwrap_or(usize::MAX));
                out.extend_from_slice(&pre[..first]);
                client.write_all(&out).is_ok() && copy_exact(upstream, client, n - first as u64)
            }
            RespBody::UntilClose => {
                out.extend_from_slice(pre);
                client.write_all(&out).is_ok() && copy_to_end(upstream, client)
            }
        };
        log.push(&head.method, &head.target, Some(res.code), None);
        let _ = client.shutdown(Shutdown::Write);
        return;
    }
}

fn copy_exact(from: &mut TcpStream, to: &mut TcpStream, mut left: u64) -> bool {
    let mut chunk = [0u8; 16 * 1024];
    while left > 0 {
        let want = chunk.len().min(usize::try_from(left).unwrap_or(usize::MAX));
        match from.read(&mut chunk[..want]) {
            Ok(0) | Err(_) => return false,
            Ok(n) => {
                if to.write_all(&chunk[..n]).is_err() {
                    return false;
                }
                left -= n as u64;
            }
        }
    }
    true
}

fn copy_to_end(from: &mut TcpStream, to: &mut TcpStream) -> bool {
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match from.read(&mut chunk) {
            Ok(0) => return true,
            Err(_) => return false,
            Ok(n) => {
                if to.write_all(&chunk[..n]).is_err() {
                    return false;
                }
            }
        }
    }
}
