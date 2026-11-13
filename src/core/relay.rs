//! [CORE-1] 평문 HTTP 프록시 중계: absolute-form 요청 하나를 목적지에 보내고 응답을 그대로 돌려주며 기록한다.
//! - 목적지에는 origin-form으로, `Via: 1.1 sumun`(Q9)과 `Connection: close`를 붙이고 hop-by-hop 헤더는 뺀다.
//! - 프록시가 만드는 오류 응답은 고정 문구 text/plain·nosniff — 입력을 되돌려 보내지 않는다(C31).
//! - 기록에는 상태 코드만 둔다(W2-b). 실패도 이유 코드와 함께 기록한다(Q11).
//! 엄격한 해석(두 Content-Length, chunked 업로드 등)·헤더 한도·패닉 격리는 CORE-2, CONNECT는 CORE-3.
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use super::flow::FlowLog;
use super::listen::Bound;

const MAX_HEAD: usize = 64 * 1024;
const MAX_HEADERS: usize = 100;
const IO_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const HOP_BY_HOP: [&str; 6] = ["connection", "proxy-connection", "keep-alive", "proxy-authorization", "te", "upgrade"];

/// 두 리스너에서 받기 시작한다(연결마다 스레드). 바로 돌아온다.
pub fn serve(bound: Bound, log: Arc<FlowLog>) {
    for l in [bound.v4, bound.v6] {
        let log = log.clone();
        thread::spawn(move || accept_loop(l, log));
    }
}

fn accept_loop(l: TcpListener, log: Arc<FlowLog>) {
    for conn in l.incoming() {
        let Ok(client) = conn else { continue };
        let log = log.clone();
        thread::spawn(move || handle(client, &log));
    }
}

fn plain(code: u16, reason: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

struct Head {
    method: String,
    target: String,
    headers: Vec<(String, Vec<u8>)>,
    len: usize,
}

enum Read1 {
    Ok(Head, Vec<u8>),
    Bad,
    Closed,
}

fn read_head(client: &mut TcpStream) -> Read1 {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        match client.read(&mut chunk) {
            Ok(0) | Err(_) => return Read1::Closed,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
        let mut hs = [httparse::EMPTY_HEADER; MAX_HEADERS];
        let mut req = httparse::Request::new(&mut hs);
        match req.parse(&buf) {
            Ok(httparse::Status::Complete(len)) => {
                let head = Head {
                    method: req.method.unwrap_or_default().to_string(),
                    target: req.path.unwrap_or_default().to_string(),
                    headers: req.headers.iter().map(|h| (h.name.to_string(), h.value.to_vec())).collect(),
                    len,
                };
                return Read1::Ok(head, buf);
            }
            Ok(httparse::Status::Partial) if buf.len() < MAX_HEAD => continue,
            _ => return Read1::Bad,
        }
    }
}

/// `http://host[:port]/path?query` → (host, port, origin-form 경로). 그 밖의 모양은 None
fn split_absolute(target: &str) -> Option<(String, u16, String)> {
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
    Some((host, port, path))
}

fn connect(host: &str, port: u16) -> Option<TcpStream> {
    let addrs = (host, port).to_socket_addrs().ok()?;
    addrs.into_iter().find_map(|a| TcpStream::connect_timeout(&a, CONNECT_TIMEOUT).ok())
}

fn handle(mut client: TcpStream, log: &FlowLog) {
    let _ = client.set_read_timeout(Some(IO_TIMEOUT));
    let _ = client.set_write_timeout(Some(IO_TIMEOUT));
    let (head, buf) = match read_head(&mut client) {
        Read1::Ok(h, b) => (h, b),
        Read1::Bad => {
            let _ = client.write_all(&plain(400, "Bad Request", "sumun: 요청을 해석할 수 없습니다\n"));
            return;
        }
        Read1::Closed => return,
    };
    let header = |name: &str| head.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_slice());

    let Some((host, port, path)) = split_absolute(&head.target) else {
        log.push(&head.method, &head.target, None, Some("bad-request"));
        let _ = client.write_all(&plain(400, "Bad Request", "sumun: 프록시 요청은 http://로 시작하는 전체 주소여야 합니다\n"));
        return;
    };
    if header("transfer-encoding").is_some() {
        log.push(&head.method, &head.target, None, Some("unsupported"));
        let _ = client.write_all(&plain(501, "Not Implemented", "sumun: 이 요청 본문 형식은 아직 지원하지 않습니다\n"));
        return;
    }
    let body_len = match header("content-length").map(|v| std::str::from_utf8(v).ok().and_then(|s| s.trim().parse::<u64>().ok())) {
        None => 0,
        Some(Some(n)) => n,
        Some(None) => {
            log.push(&head.method, &head.target, None, Some("bad-request"));
            let _ = client.write_all(&plain(400, "Bad Request", "sumun: 요청을 해석할 수 없습니다\n"));
            return;
        }
    };

    let Some(mut upstream) = connect(&host, port) else {
        log.push(&head.method, &head.target, None, Some("unreachable"));
        let _ = client.write_all(&plain(502, "Bad Gateway", "sumun: 목적지에 연결하지 못했습니다\n"));
        return;
    };
    let _ = upstream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = upstream.set_write_timeout(Some(IO_TIMEOUT));

    // 목적지로 보낼 머리: origin-form, hop-by-hop 제외, Via·Connection: close
    let mut out = format!("{} {} HTTP/1.1\r\n", head.method, path).into_bytes();
    let mut has_host = false;
    for (name, value) in &head.headers {
        let lower = name.to_ascii_lowercase();
        if HOP_BY_HOP.contains(&lower.as_str()) {
            continue;
        }
        has_host |= lower == "host";
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(b": ");
        out.extend_from_slice(value);
        out.extend_from_slice(b"\r\n");
    }
    if !has_host {
        let h = if host.contains(':') { format!("[{host}]") } else { host.clone() };
        out.extend_from_slice(format!("Host: {h}:{port}\r\n").as_bytes());
    }
    out.extend_from_slice(b"Via: 1.1 sumun\r\nConnection: close\r\n\r\n");

    // 본문: Content-Length만큼(머리와 함께 이미 읽은 몫 + 나머지)
    let already = &buf[head.len..];
    let first = already.len().min(body_len as usize);
    out.extend_from_slice(&already[..first]);
    let sent_ok = upstream.write_all(&out).is_ok() && copy_exact(&mut client, &mut upstream, body_len - first as u64);
    if !sent_ok {
        log.push(&head.method, &head.target, None, Some("unreachable"));
        let _ = client.write_all(&plain(502, "Bad Gateway", "sumun: 목적지에 연결하지 못했습니다\n"));
        return;
    }

    // 응답: 끝날 때까지 그대로 돌려주고 첫 줄에서 상태 코드만 읽는다
    let mut status: Option<u16> = None;
    let mut seen = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match upstream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if status.is_none() && seen.len() < 64 {
                    seen.extend_from_slice(&chunk[..n.min(64)]);
                    status = status_code(&seen);
                }
                if client.write_all(&chunk[..n]).is_err() {
                    break;
                }
            }
        }
    }
    if seen.is_empty() {
        log.push(&head.method, &head.target, None, Some("bad-response"));
        let _ = client.write_all(&plain(502, "Bad Gateway", "sumun: 목적지가 응답하지 않았습니다\n"));
        return;
    }
    log.push(&head.method, &head.target, status, if status.is_some() { None } else { Some("bad-response") });
    let _ = client.shutdown(std::net::Shutdown::Write);
}

fn copy_exact(from: &mut TcpStream, to: &mut TcpStream, mut left: u64) -> bool {
    let mut chunk = [0u8; 16 * 1024];
    while left > 0 {
        let want = chunk.len().min(left as usize);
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

/// "HTTP/1.x NNN" → NNN
fn status_code(b: &[u8]) -> Option<u16> {
    let s = b.get(..12)?;
    if !s.starts_with(b"HTTP/1.") || s[8] != b' ' {
        return None;
    }
    std::str::from_utf8(&s[9..12]).ok()?.parse().ok()
}
