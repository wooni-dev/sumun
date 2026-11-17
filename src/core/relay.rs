//! [CORE-1·CORE-2·CORE-3] 프록시 중계: 평문 absolute-form 요청 하나를 목적지에 보내고 응답을 돌려주며 기록하고,
//! CONNECT는 터널(복호화 없음)을 연다.
//! - 연결 하나에 요청 하나: 목적지에도 클라이언트에도 `Connection: close`. 응답이 다음 요청으로 섞일 길이 없다(C5·C6).
//! - 목적지에는 origin-form, Host는 URL의 호스트[:포트](C7), `Via: 1.1 sumun`(Q9). hop-by-hop과 Connection에 적힌 헤더는 뺀다(C7).
//! - 엄격한 해석은 http1.rs(C6·C15·Q10). 루프는 Via의 sumun 표시나 자기 포트로 풀리는 목적지로 판정해 508(C4·T12).
//! - 프록시가 만드는 오류 응답은 고정 문구 text/plain·nosniff — 입력을 되돌려 보내지 않는다(C31).
//! - 기록에는 상태 코드만 둔다(W2-b). 거절·실패도 이유 코드와 함께 기록한다(Q11).
//! - 연결마다 guard::isolate로 감싼다: 패닉이 나도 그 연결만 닫고 기록 internal(Q12).
//! - [CORE-3] 한도(Limits, 결정 K1·K2): 동시 연결 수(넘으면 503 busy), 요청 머리 총 시간(408 timeout — 한 바이트도 안 보낸
//!   연결은 기록 없이 닫음), 목적지 연결 합계 시간(502 unreachable), 평문 응답 머리 대기(504 timeout). 머리 뒤 응답 몸과 터널은
//!   시간 제한 없이 TCP keepalive로 상대가 살아 있는지만 본다(K5).
//! - [CORE-3] CONNECT: 대상 확인(K7) → 연결 전에 기록 한 줄(T6) → 루프 508 → 연결 → 200 → tunnel::pipe → 같은 줄에 크기·시간(K4·K6).
//! - [CORE-4] 평문·CONNECT 모두 `route`: 호스트 모양(dest::parse_host, L9·L12·L13 — 400) → Via 루프 508 → dest::decide(해석은 한 번,
//!   연결 합계 시간 안) → 자기 포트 508 → 리바인딩 403(고정 문구, 막힌 주소는 기록에만) → connect_staggered. 기록에 실제 연결 주소(C10).
//! - [CORE-4b] 허용 목록(`serve_full`)의 이름은 내부 주소여도 연결하고 기록에 허용 표시(M14). 루프 508은 그대로 먼저(L14·A9·A10).
//! - [CORE-5c] 목적지에 연결한 평문 요청의 헤더(받은 그대로)·요청 몸·응답 헤더·응답 몸을 기록에 담는다(앞 1MiB — capture.rs).
//!   중계는 지금처럼 받은 그대로 전부. chunked 응답은 기록에만 푼 데이터를(N6), 압축은 풀지 않는다(N5).
//! - [CORE-5b] 프록시가 고정 응답을 실제로 보내면 그 코드를 기록의 local에 남긴다(N10 — 목적지 응답 status와 구별).
//! - [APP-6] 평문 요청이 다른 사이트에서 왔고(origin::foreign) 판정한 실제 주소에 내부 주소가 있으면 연결 전에 403 private-net(X15).
//!   CONNECT는 출처 머리가 없어 판정하지 않는다(Q2). v4를 품은 v6 리터럴(내부)은 둘 다 403 private-net(Q10).
//! - [CORE-5] 평문도 머리를 받자마자 줄을 만들고(N2 (다)) 거절·연결 주소·응답 머리의 상태를 같은 줄에 채운다. 기록 멈춤은 FlowLog가 맡는다.
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use super::allow::Allow;
use super::capture::Chunks;
use super::dest::{self, Decision, Host, Net};
use super::flow::FlowLog;
use super::guard;
use super::http1::{self, CopyErr, Headers, Parsed, ReqBody, ReqHead, RespBody};
use super::listen::Bound;
use super::origin;
use super::tunnel;

/// 요청 몸을 읽을 때·응답을 쓸 때 한 번의 읽기·쓰기 제한
const IO_TIMEOUT: Duration = Duration::from_secs(30);
/// 한도에 걸려 503을 보내는 중인 연결의 최대 수 — 넘으면 응답 없이 닫는다
const MAX_REJECTING: usize = 64;
const HOP_BY_HOP: [&str; 8] = ["connection", "proxy-connection", "keep-alive", "proxy-authorization", "proxy-authenticate", "te", "upgrade", "trailer"];

/// 자원 한도(결정 K1·K2). 기본값이 제품 값이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// 동시에 처리하는 연결(평문 + 터널) 수
    pub max_conns: usize,
    /// 연결을 받은 때부터 요청 머리를 다 받기까지
    pub head_total: Duration,
    /// 목적지 연결(주소 여러 개 합계)
    pub connect_total: Duration,
    /// 평문: 요청을 보낸 뒤 응답 머리를 다 받기까지
    pub response_head: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self { max_conns: 1000, head_total: Duration::from_secs(30), connect_total: Duration::from_secs(10), response_head: Duration::from_secs(300) }
    }
}

/// TCP keepalive: 60초 조용하면 10초 간격으로 상대가 살아 있는지 확인한다(K5).
pub fn tune(s: &TcpStream) {
    let r = socket2::SockRef::from(s);
    let _ = r.set_keepalive(true);
    let _ = r.set_tcp_keepalive(&socket2::TcpKeepalive::new().with_time(Duration::from_secs(60)).with_interval(Duration::from_secs(10)));
}

/// 기본 한도로 받기 시작한다.
pub fn serve(bound: Bound, log: Arc<FlowLog>) {
    serve_with(bound, log, Limits::default())
}

/// 두 리스너에서 받기 시작한다(연결마다 스레드). 바로 돌아온다. 해석기·인터페이스 주소는 OS 것.
pub fn serve_with(bound: Bound, log: Arc<FlowLog>, limits: Limits) {
    serve_net(bound, log, limits, Net::system())
}

/// [CORE-4] 해석기·인터페이스 주소를 넘겨 받기 시작한다(테스트 주입은 이 Rust API로만, B14).
pub fn serve_net(bound: Bound, log: Arc<FlowLog>, limits: Limits, net: Net) {
    serve_full(bound, log, limits, net, Allow::default())
}

/// [CORE-4b] 허용 이름 목록까지 넘겨 받기 시작한다(앱은 settings.json에서 읽은 목록, 테스트는 Rust 값 — B14).
pub fn serve_full(bound: Bound, log: Arc<FlowLog>, limits: Limits, net: Net, allow: Allow) {
    let own_port = bound.v4.local_addr().map(|a| a.port()).unwrap_or(0);
    let ctx = Arc::new(Ctx { own_port, limits, net, allow });
    let active = Arc::new(AtomicUsize::new(0));
    let rejecting = Arc::new(AtomicUsize::new(0));
    for l in [bound.v4, bound.v6] {
        let (log, ctx, active, rejecting) = (log.clone(), ctx.clone(), active.clone(), rejecting.clone());
        thread::spawn(move || accept_loop(l, log, ctx, active, rejecting));
    }
}

// 연결마다 함께 넘기는 설정
struct Ctx {
    own_port: u16,
    limits: Limits,
    net: Net,
    allow: Allow,
}

// 처리 중인 연결 하나 — 끝나면(패닉 포함) 자리를 돌려준다
struct Slot(Arc<AtomicUsize>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn accept_loop(l: TcpListener, log: Arc<FlowLog>, ctx: Arc<Ctx>, active: Arc<AtomicUsize>, rejecting: Arc<AtomicUsize>) {
    for conn in l.incoming() {
        let client = match conn {
            Ok(c) => c,
            Err(_) => {
                // 같은 오류가 이어져도 쉬지 않고 돌지 않게(T18)
                thread::sleep(Duration::from_millis(50));
                continue;
            }
        };
        let accepted_at = Instant::now();
        if active.fetch_add(1, Ordering::SeqCst) >= ctx.limits.max_conns {
            active.fetch_sub(1, Ordering::SeqCst);
            busy(client, &log, &rejecting);
            continue;
        }
        let slot = Slot(active.clone());
        let (log2, ctx2) = (log.clone(), ctx.clone());
        let spawned = thread::Builder::new().spawn(move || {
            let _slot = slot;
            if guard::isolate(|| handle(client, &log2, &ctx2, accepted_at)).is_err() {
                log2.push("", "", None, Some("internal"));
            }
        });
        // 스레드를 만들지 못하면 패닉하지 않고 그 연결만 버린다(T14)
        if spawned.is_err() {
            log.push("", "", None, Some("busy"));
        }
    }
}

// 한도를 넘은 연결: 기록하고, 별도 스레드(최대 MAX_REJECTING개)에서 503을 보낸다
fn busy(mut client: TcpStream, log: &FlowLog, rejecting: &Arc<AtomicUsize>) {
    let id = log.push("", "", None, Some("busy"));
    if rejecting.fetch_add(1, Ordering::SeqCst) >= MAX_REJECTING {
        rejecting.fetch_sub(1, Ordering::SeqCst);
        return;
    }
    // [CORE-5b] 503을 실제로 보내는 경우만 프록시가 보낸 코드로 남긴다(N10)
    log.set_local(id, BUSY.0);
    let r2 = rejecting.clone();
    let spawned = thread::Builder::new().spawn(move || {
        let (c, r, b) = BUSY;
        reject(&mut client, c, r, b);
        r2.fetch_sub(1, Ordering::SeqCst);
    });
    if spawned.is_err() {
        rejecting.fetch_sub(1, Ordering::SeqCst);
    }
}

fn plain(code: u16, reason: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

// 고정 오류 응답을 보내고, 클라이언트가 보내던 나머지를 최대 0.5초·1MiB 버린다 — 읽지 않은 채 닫으면 RST로 응답이 사라질 수 있다
fn reject(client: &mut TcpStream, code: u16, reason: &str, body: &str) {
    let _ = client.set_write_timeout(Some(Duration::from_secs(5)));
    let _ = client.write_all(&plain(code, reason, body));
    let _ = client.shutdown(Shutdown::Write);
    let until = Instant::now() + Duration::from_millis(500);
    let mut sink = [0u8; 16 * 1024];
    let mut left = 1024 * 1024;
    while left > 0 {
        let now = Instant::now();
        if now >= until || client.set_read_timeout(Some(until - now)).is_err() {
            break;
        }
        match client.read(&mut sink) {
            Ok(0) | Err(_) => break,
            Ok(n) => left -= n.min(left),
        }
    }
}

type Reply = (u16, &'static str, &'static str);
const BAD_REQUEST: Reply = (400, "Bad Request", "sumun: 요청을 해석할 수 없습니다\n");
const NOT_ABSOLUTE: Reply = (400, "Bad Request", "sumun: 프록시 요청은 http://로 시작하는 전체 주소여야 합니다\n");
const BAD_TARGET: Reply = (400, "Bad Request", "sumun: CONNECT 대상은 호스트:포트 모양이어야 합니다\n");
const BAD_HOST: Reply = (400, "Bad Request", "sumun: 목적지 호스트 모양이 올바르지 않습니다\n");
const REBIND: Reply = (403, "Forbidden", "sumun: 내부 주소로 풀리는 이름이라 막았습니다\n");
// [APP-6] 출처 글자를 되돌려 보내지 않는 고정 문구(Q8·Q9)
const PRIVATE_NET: Reply = (403, "Forbidden", "sumun: 다른 사이트에서 이 PC·내부망 주소로 보낸 요청이라 막았습니다\n");
const HEAD_TIMEOUT: Reply = (408, "Request Timeout", "sumun: 요청 머리가 제때 도착하지 않았습니다\n");
const EXPECTATION: Reply = (417, "Expectation Failed", "sumun: 이 Expect 값은 지원하지 않습니다\n");
const TOO_LARGE: Reply = (431, "Request Header Fields Too Large", "sumun: 요청 헤더가 너무 큽니다\n");
const UNREACHABLE: Reply = (502, "Bad Gateway", "sumun: 목적지에 연결하지 못했습니다\n");
const BAD_RESPONSE: Reply = (502, "Bad Gateway", "sumun: 목적지 응답을 해석할 수 없습니다\n");
const BUSY: Reply = (503, "Service Unavailable", "sumun: 연결이 너무 많습니다\n");
const RESPONSE_TIMEOUT: Reply = (504, "Gateway Timeout", "sumun: 목적지가 제때 응답하지 않았습니다\n");
const LOOP: Reply = (508, "Loop Detected", "sumun: 프록시가 자기 자신에게 보내는 요청입니다\n");

fn is_timeout(e: &std::io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)
}

enum ReadHead {
    Ok(ReqHead, Vec<u8>),
    TooLarge,
    Bad,
    Closed,
    /// 마감까지 머리가 끝나지 않음. any = 한 바이트라도 받았는지
    Timeout { any: bool },
}

fn read_head(client: &mut TcpStream, deadline: Instant) -> ReadHead {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let now = Instant::now();
        if now >= deadline || client.set_read_timeout(Some(deadline - now)).is_err() {
            return ReadHead::Timeout { any: !buf.is_empty() };
        }
        match client.read(&mut chunk) {
            Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
            Err(e) if is_timeout(&e) => return ReadHead::Timeout { any: !buf.is_empty() },
            _ if buf.is_empty() => return ReadHead::Closed,
            _ => return ReadHead::Bad,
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
    /// URL에 적힌 호스트 글자(IPv6는 괄호 포함) — dest::parse_host로 판정한다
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
        (format!("[{}]", &v6[..close]), port)
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse::<u16>().ok()?),
            None => (authority.to_string(), 80),
        }
    };
    if host.is_empty() || host == "[]" || port == 0 {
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

// 목적지로 가지 못한 이유: 기록 이유 코드, 응답, 막힌 주소(리바인딩일 때, L11)
struct Refused {
    why: &'static str,
    reply: Reply,
    blocked: Option<String>,
}

fn refused(why: &'static str, reply: Reply) -> Refused {
    Refused { why, reply, blocked: None }
}

/// [CORE-4] 평문·CONNECT 공용: Via 루프 508 → 판정(해석 포함, 연결 합계 시간 안 — L10) → 자기 포트 508 → 리바인딩 403 → 연결(L8·L14).
/// 해석은 dest::decide 안에서 한 번뿐이고, 판정한 주소 목록으로만 연결한다(B5).
/// [CORE-4b] 돌려주는 bool = 허용 목록 덕분에 연결했는가(M14). 허용 이름도 목록 전체의 자기 포트 508을 본다(A9).
/// [APP-6] `cross` = 다른 사이트에서 온 평문 요청(origin::foreign). 판정한 실제 주소 중 내부 주소가 있으면 연결 전에 403 private-net(Q7·Q9·V13).
/// v4를 품은 v6 리터럴(내부)은 평문·CONNECT 모두 403 private-net(Q10).
fn route(host: &Host, port: u16, headers: &Headers, ctx: &Ctx, cross: bool) -> Result<(TcpStream, SocketAddr, bool), Refused> {
    if passed_sumun(headers) {
        return Err(refused("loop", LOOP));
    }
    if let Host::Ip(ip) = host {
        if origin::embedded_internal(*ip) {
            return Err(Refused { why: "private-net", reply: PRIVATE_NET, blocked: Some(ip.to_string()) });
        }
    }
    let deadline = Instant::now() + ctx.limits.connect_total;
    let (addrs, allowed) = match dest::decide_with(host, port, &ctx.net, &ctx.allow, deadline) {
        Decision::Unreachable => return Err(refused("unreachable", UNREACHABLE)),
        Decision::Rebind(ip) => {
            if is_self(&SocketAddr::new(ip, port), ctx.own_port) {
                return Err(refused("loop", LOOP));
            }
            return Err(Refused { why: "rebind", reply: REBIND, blocked: Some(ip.to_string()) });
        }
        Decision::Connect(addrs) => (addrs, false),
        Decision::Allowed(addrs) => (addrs, true),
    };
    if addrs.iter().any(|a| is_self(a, ctx.own_port)) {
        return Err(refused("loop", LOOP));
    }
    if cross {
        if let Some(a) = addrs.iter().find(|a| dest::is_internal(a.ip())) {
            return Err(Refused { why: "private-net", reply: PRIVATE_NET, blocked: Some(a.ip().to_string()) });
        }
    }
    let (s, at) = dest::connect_staggered(&addrs, deadline).ok_or_else(|| refused("unreachable", UNREACHABLE))?;
    Ok((s, at, allowed))
}

fn handle(mut client: TcpStream, log: &FlowLog, ctx: &Ctx, accepted_at: Instant) {
    let _ = client.set_write_timeout(Some(IO_TIMEOUT));
    let (head, buf) = match read_head(&mut client, accepted_at + ctx.limits.head_total) {
        ReadHead::Ok(h, b) => (h, b),
        ReadHead::TooLarge => {
            let id = log.push("", "", None, Some("headers-too-large"));
            log.set_local(id, TOO_LARGE.0);
            let (c, r, b) = TOO_LARGE;
            return reject(&mut client, c, r, b);
        }
        ReadHead::Bad => {
            let id = log.push("", "", None, Some("bad-request"));
            log.set_local(id, BAD_REQUEST.0);
            let (c, r, b) = BAD_REQUEST;
            return reject(&mut client, c, r, b);
        }
        ReadHead::Timeout { any: true } => {
            let id = log.push("", "", None, Some("timeout"));
            log.set_local(id, HEAD_TIMEOUT.0);
            let (c, r, b) = HEAD_TIMEOUT;
            return reject(&mut client, c, r, b);
        }
        // 한 바이트도 보내지 않은 연결(브라우저가 미리 열어 둔 연결일 수 있음)은 기록 없이 닫는다
        ReadHead::Timeout { any: false } | ReadHead::Closed => return,
    };
    let _ = client.set_read_timeout(Some(IO_TIMEOUT));
    if head.method == "CONNECT" {
        return connect_tunnel(client, &head, &buf, log, ctx);
    }
    plain_request(client, &head, &buf, log, ctx);
}

fn connect_tunnel(mut client: TcpStream, head: &ReqHead, buf: &[u8], log: &FlowLog, ctx: &Ctx) {
    let fail_new = |client: &mut TcpStream, why: &str, (c, r, b): Reply| {
        let id = log.push(&head.method, &head.target, None, Some(why));
        log.set_local(id, c);
        reject(client, c, r, b);
    };
    if head.bare_lf {
        return fail_new(&mut client, "bad-request", BAD_REQUEST);
    }
    // 모양(K7) 뒤 호스트 판정 규칙(L9·L12 — 숫자 이름·쓸모없는 IP)도 같은 400
    let host = tunnel::parse_authority(&head.target).and_then(|(h, p)| {
        let text = if h.contains(':') { format!("[{h}]") } else { h };
        dest::parse_host(&text).map(|host| (host, p))
    });
    let Some((host, port)) = host else {
        return fail_new(&mut client, "bad-request", BAD_TARGET);
    };
    // 연결을 기다리기 전에 줄을 만든다(T6)
    let started = Instant::now();
    let id = log.start(&head.method, &head.target);
    // [APP-6] 터널은 출처 머리가 없어 다른 사이트인지 알 수 없다 — 출처 판정 없음(Q2), v4를 품은 v6 리터럴만 막는다(Q10)
    let upstream = match route(&host, port, &head.headers, ctx, false) {
        Ok((s, at, allowed)) => {
            log.set_addr(id, &at.to_string());
            if allowed {
                log.set_allowed(id);
            }
            s
        }
        Err(e) => {
            if let Some(ip) = &e.blocked {
                log.set_blocked(id, ip);
            }
            log.set_result(id, None, Some(e.why));
            let (c, r, b) = e.reply;
            log.set_local(id, c);
            return reject(&mut client, c, r, b);
        }
    };
    if client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n").is_err() {
        log.set_result(id, None, Some("unreachable"));
        return;
    }
    log.set_result(id, Some(200), None);
    // 터널에는 시간 제한을 두지 않고 keepalive로 상대가 살아 있는지만 본다(K5)
    for s in [&client, &upstream] {
        let _ = s.set_read_timeout(None);
        let _ = s.set_write_timeout(None);
        tune(s);
    }
    let (up, down) = tunnel::pipe(client, upstream, &buf[head.len..]);
    log.set_size(id, up, down, started.elapsed().as_millis() as u64);
}

fn plain_request(mut client: TcpStream, head: &ReqHead, buf: &[u8], log: &FlowLog, ctx: &Ctx) {
    // [CORE-5] 머리를 받자마자 줄을 만들고(N2 (다)) 결과는 같은 줄에 채운다. 멈춘 동안이면 id 0 — 채우기도 아무 줄에 닿지 않는다(N1 (가))
    let id = log.start(&head.method, &head.target);
    let fail = |client: &mut TcpStream, why: &str, (c, r, b): Reply| {
        log.set_result(id, None, Some(why));
        log.set_local(id, c);
        reject(client, c, r, b);
    };

    if head.bare_lf {
        return fail(&mut client, "bad-request", BAD_REQUEST);
    }
    let Some(t) = split_absolute(&head.target) else {
        return fail(&mut client, "bad-request", NOT_ABSOLUTE);
    };
    // 호스트 글자 규칙은 CONNECT와 같다(L13)
    let Some(host) = dest::parse_host(&t.host) else {
        return fail(&mut client, "bad-request", BAD_HOST);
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
    // [APP-6] 다른 사이트에서 온 요청인가(출처 머리 판정, 목적지가 내부 주소일 때만 route가 쓴다 — Q7)
    let own = (ctx.net.own_ips)();
    let cross = origin::foreign(&head.headers, &head.method, &host, &own, &ctx.allow);
    let (mut upstream, at, allowed) = match route(&host, t.port, &head.headers, ctx, cross) {
        Ok(v) => v,
        Err(e) => {
            if let Some(ip) = &e.blocked {
                log.set_blocked(id, ip);
            }
            return fail(&mut client, e.why, e.reply);
        }
    };
    // 연결한 뒤의 실패도 연결 주소와 함께 남는다(같은 줄)
    log.set_addr(id, &at.to_string());
    if allowed {
        log.set_allowed(id);
    }
    // [CORE-5c] 목적지에 연결한 요청만 헤더·본문을 담는다(R2). 헤더는 클라이언트가 보낸 그대로(N17)
    log.set_req_headers(id, head.headers.clone());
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
    let mut keep = |b: &[u8]| log.add_req_body(id, b);
    let sent = match body {
        ReqBody::Length(n) => {
            let first = already.len().min(usize::try_from(n).unwrap_or(usize::MAX));
            let ok = upstream.write_all(&already[..first]).is_ok() && {
                keep(&already[..first]);
                copy_exact(&mut client, &mut upstream, n - first as u64, &mut keep)
            };
            if ok {
                Ok(())
            } else {
                Err(CopyErr::Io)
            }
        }
        ReqBody::Chunked => http1::copy_chunked(already, &mut client, &mut upstream, &mut keep),
    };
    log.end_req_body(id, sent.is_ok());
    match sent {
        Ok(()) => {}
        Err(CopyErr::Bad) => return fail(&mut client, "bad-request", BAD_REQUEST),
        Err(CopyErr::Io) => return fail(&mut client, "unreachable", UNREACHABLE),
    }

    relay_response(&mut client, &mut upstream, head, log, id, Instant::now() + ctx.limits.response_head);
}

fn relay_response(client: &mut TcpStream, upstream: &mut TcpStream, head: &ReqHead, log: &FlowLog, id: u64, deadline: Instant) {
    let fail = |client: &mut TcpStream, why: &str, (c, r, b): Reply| {
        log.set_result(id, None, Some(why));
        log.set_local(id, c);
        reject(client, c, r, b);
    };
    let mut rbuf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let res = match http1::parse_response(&rbuf) {
            Parsed::Complete(r) => r,
            Parsed::Partial => {
                let now = Instant::now();
                if now >= deadline || upstream.set_read_timeout(Some(deadline - now)).is_err() {
                    return fail(client, "timeout", RESPONSE_TIMEOUT);
                }
                match upstream.read(&mut chunk) {
                    Ok(n) if n > 0 => {
                        rbuf.extend_from_slice(&chunk[..n]);
                        continue;
                    }
                    Err(e) if is_timeout(&e) => return fail(client, "timeout", RESPONSE_TIMEOUT),
                    _ => return fail(client, "bad-response", BAD_RESPONSE),
                }
            }
            Parsed::TooLarge | Parsed::Bad => return fail(client, "bad-response", BAD_RESPONSE),
        };
        // 요청하지 않은 101(Upgrade는 넘기지 않았다)
        if res.code == 101 {
            return fail(client, "bad-response", BAD_RESPONSE);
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
            return fail(client, "bad-response", BAD_RESPONSE);
        };
        // [CORE-5c] 목적지가 보낸 응답 헤더 그대로. chunked 응답은 중계는 그대로 하고 기록에는 푼 데이터를(N6)
        log.set_resp_headers(id, res.headers.clone());
        let decode = framing == RespBody::UntilClose && !http1::values(&res.headers, "transfer-encoding").is_empty();
        // 머리 뒤의 몸은 시간 제한 없이(조용한 SSE·롱폴, G1) keepalive로만 본다
        let _ = upstream.set_read_timeout(None);
        tune(upstream);
        tune(client);
        out.extend_from_slice(b"Connection: close\r\n\r\n");
        // [CORE-5] 응답 머리가 오면 바로 상태를 채운다 — 몸이 끝나지 않는 SSE·롱폴도 열린 동안 보인다(N2 (다))
        log.set_result(id, Some(res.code), None);
        let pre = &rbuf[res.len..];
        let mut chunks = Chunks::new();
        let mut keep = |b: &[u8]| {
            if decode {
                chunks.feed(b, &mut |d| log.add_resp_body(id, d));
            } else {
                log.add_resp_body(id, b);
            }
        };
        let complete = match framing {
            RespBody::None => client.write_all(&out).is_ok(),
            RespBody::Length(n) => {
                let first = pre.len().min(usize::try_from(n).unwrap_or(usize::MAX));
                out.extend_from_slice(&pre[..first]);
                keep(&pre[..first]);
                client.write_all(&out).is_ok() && copy_exact(upstream, client, n - first as u64, &mut keep)
            }
            RespBody::UntilClose => {
                out.extend_from_slice(pre);
                keep(pre);
                client.write_all(&out).is_ok() && copy_to_end(upstream, client, &mut keep)
            }
        };
        let (complete, unparsed) = if decode { (chunks.done(), chunks.bad()) } else { (complete, false) };
        log.end_resp_body(id, complete, unparsed);
        let _ = client.shutdown(Shutdown::Write);
        return;
    }
}

// [CORE-5c] 넘긴 조각을 `keep`으로도 준다(기록용 — 앞 1MiB만 보관)
fn copy_exact(from: &mut TcpStream, to: &mut TcpStream, mut left: u64, keep: &mut dyn FnMut(&[u8])) -> bool {
    let mut chunk = [0u8; 16 * 1024];
    while left > 0 {
        let want = chunk.len().min(usize::try_from(left).unwrap_or(usize::MAX));
        match from.read(&mut chunk[..want]) {
            Ok(0) | Err(_) => return false,
            Ok(n) => {
                if to.write_all(&chunk[..n]).is_err() {
                    return false;
                }
                keep(&chunk[..n]);
                left -= n as u64;
            }
        }
    }
    true
}

fn copy_to_end(from: &mut TcpStream, to: &mut TcpStream, keep: &mut dyn FnMut(&[u8])) -> bool {
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match from.read(&mut chunk) {
            Ok(0) => return true,
            Err(_) => return false,
            Ok(n) => {
                if to.write_all(&chunk[..n]).is_err() {
                    return false;
                }
                keep(&chunk[..n]);
            }
        }
    }
}
