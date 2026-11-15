//! [CORE-4] 목적지 판정: 요청한 호스트 글자 → 연결할 주소 목록, 또는 거절(사례 core4-cases.md, 결정 L1~L14).
//! - `parse_host`: 글자 모양(K7과 같게, L13). 숫자처럼 생긴 이름은 엄격한 IPv4만(L9). 쓸모없는 IP 글자는 거절(L12).
//!   `localhost`·`*.localhost`는 대소문자·끝 점 하나를 정규화한 뒤 예외 이름(L7). 글자에 localhost가 "들어 있는" 것은 예외가 아니다(B6).
//! - `is_internal`: 루프백·사설·링크 로컬·특수 주소(L3). v4를 품은 v6는 품은 v4로 판정하고, 6to4·Teredo는 겉모양(공개)으로 본다.
//! - `decide`: IP 글자는 그 주소만, 예외 이름은 ::1·127.0.0.1(해석기를 부르지 않음, B9), 그 밖 이름은 해석기를 **한 번** 불러(B5)
//!   하나라도 내부 주소이거나 이 PC 인터페이스 주소면 Rebind(L2·L4). 해석도 마감 안에서만 기다린다(L10).
//! - `connect_staggered`: 첫 주소부터, 0.25초마다(또는 앞 시도가 실패하면 바로) 다음 주소도 함께 시도해 먼저 붙은 쪽(L8).
//! - [CORE-4b] `decide_with`: 허용 목록(allow.rs)의 이름은 내부 주소여도 Allowed, 쓸모없는 주소면 그래도 Rebind(M6·M7).
//! - 해석기·인터페이스 주소는 `Net`으로 받는다. 제품은 `Net::system()`, 테스트는 Rust API로만 바꾼다(B14 — 환경 변수·인자·파일 입구 없음).
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use super::allow::Allow;

/// 연결 시도 사이 간격(L8)
const STAGGER: Duration = Duration::from_millis(250);
/// 동시에 기다리는 해석 스레드 상한 — getaddrinfo는 중간에 끊을 수 없어 마감 뒤에도 스레드가 남는다(B20)
const MAX_RESOLVING: usize = 64;
/// 인터페이스 주소를 다시 읽는 간격(L4)
const OWN_IPS_TTL: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Host {
    /// IP 글자(사용자가 직접 친 주소 — 내부 주소여도 허용, G3)
    Ip(IpAddr),
    /// `localhost`·`*.localhost` — 프록시가 루프백으로 바꾼다(L7)
    Local,
    /// 그 밖의 이름(소문자, 끝 점 뗌)
    Name(String),
}

pub type Resolve = Arc<dyn Fn(&str, u16) -> io::Result<Vec<SocketAddr>> + Send + Sync>;
pub type OwnIps = Arc<dyn Fn() -> Vec<IpAddr> + Send + Sync>;

/// 이름 해석기와 이 PC 인터페이스 주소
#[derive(Clone)]
pub struct Net {
    pub resolve: Resolve,
    pub own_ips: OwnIps,
}

impl Net {
    /// OS 해석기(getaddrinfo)와 OS 인터페이스 주소(30초 캐시)
    pub fn system() -> Self {
        let cache: Arc<Mutex<Option<(Instant, Vec<IpAddr>)>>> = Arc::new(Mutex::new(None));
        Self {
            resolve: Arc::new(|name, port| (name, port).to_socket_addrs().map(|a| a.collect())),
            own_ips: Arc::new(move || {
                let mut g = cache.lock().unwrap_or_else(|e| e.into_inner());
                match &*g {
                    Some((at, v)) if at.elapsed() < OWN_IPS_TTL => v.clone(),
                    _ => {
                        let v = interface_ips();
                        *g = Some((Instant::now(), v.clone()));
                        v
                    }
                }
            }),
        }
    }
}

impl Default for Net {
    fn default() -> Self {
        Self::system()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Connect(Vec<SocketAddr>),
    /// 이름이 내부 주소로 풀림 — 문제가 된 (첫) 주소
    Rebind(IpAddr),
    /// [CORE-4b] 허용 목록의 이름 — 내부 주소여도 연결한다(루프 검사는 relay가 그대로)
    Allowed(Vec<SocketAddr>),
    Unreachable,
}

// 마지막 라벨이 숫자뿐이거나 0x+16진이면 IPv4 표기로 본다(WHATWG URL과 같은 기준, L9)
fn numeric_label(l: &str) -> bool {
    let hex = l.strip_prefix("0x").or_else(|| l.strip_prefix("0X"));
    match hex {
        Some(h) => h.bytes().all(|b| b.is_ascii_hexdigit()),
        None => !l.is_empty() && l.bytes().all(|b| b.is_ascii_digit()),
    }
}

// 목적지로 쓸모없는 IP(L12): 미지정·0/8·멀티캐스트·브로드캐스트(품은 v4 포함)
fn useless(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(a) => a.octets()[0] == 0 || a.is_multicast() || a.is_broadcast(),
        IpAddr::V6(a) => a.is_unspecified() || a.is_multicast(),
    }
}

fn literal(ip: IpAddr) -> Option<Host> {
    (!useless(ip)).then_some(Host::Ip(ip))
}

/// 호스트 글자(IPv6는 괄호 포함) → Host. 모양이 틀리면 None(400).
pub fn parse_host(s: &str) -> Option<Host> {
    if s.is_empty() || !s.is_ascii() {
        return None;
    }
    if let Some(inner) = s.strip_prefix('[') {
        // 범위 ID(`%`)는 Ipv6Addr 해석이 거부한다
        let v6: Ipv6Addr = inner.strip_suffix(']')?.parse().ok()?;
        return literal(IpAddr::V6(v6));
    }
    if !s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')) {
        return None;
    }
    let trailing_dot = s.ends_with('.');
    let name = s.strip_suffix('.').unwrap_or(s);
    if name.is_empty() || name.split('.').any(str::is_empty) {
        return None;
    }
    if name.rsplit('.').next().is_some_and(numeric_label) {
        // 엄격한 점 4개 십진만(줄임·8진·16진·끝 점 거절)
        if trailing_dot {
            return None;
        }
        return literal(IpAddr::V4(name.parse::<Ipv4Addr>().ok()?));
    }
    let lower = name.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") {
        return Some(Host::Local);
    }
    Some(Host::Name(lower))
}

fn v4_internal(a: Ipv4Addr) -> bool {
    let o = a.octets();
    o[0] == 0
        || o[0] == 10
        || o[0] == 127
        || (o[0] == 100 && (64..=127).contains(&o[1]))
        || (o[0] == 169 && o[1] == 254)
        || (o[0] == 172 && (16..=31).contains(&o[1]))
        || (o[0] == 192 && o[1] == 168)
        || o[0] >= 224
}

// v6 안에 품은 v4: ::ffff:a.b.c.d, ::ffff:0:a.b.c.d, ::a.b.c.d(compatible), 64:ff9b::/96, 64:ff9b:1::/48
fn embedded_v4(a: Ipv6Addr) -> Option<Ipv4Addr> {
    let s = a.segments();
    let tail = Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8);
    let zero = |r: std::ops::Range<usize>| s[r].iter().all(|&x| x == 0);
    let mapped = zero(0..5) && s[5] == 0xffff;
    let translated = zero(0..4) && s[4] == 0xffff && s[5] == 0;
    let compatible = zero(0..6);
    let nat64 = s[0] == 0x64 && s[1] == 0xff9b && (zero(2..6) || s[2] == 1);
    (mapped || translated || compatible || nat64).then_some(tail)
}

/// 루프백·사설·링크 로컬·특수 주소인가(L3)
pub fn is_internal(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => v4_internal(a),
        IpAddr::V6(a) => match embedded_v4(a) {
            Some(v4) => v4_internal(v4),
            None => {
                let s0 = a.segments()[0];
                a.is_unspecified()
                    || a.is_loopback()
                    || (s0 & 0xfe00) == 0xfc00 // fc00::/7
                    || (s0 & 0xffc0) == 0xfe80 // fe80::/10
                    || (s0 & 0xffc0) == 0xfec0 // fec0::/10
                    || (s0 & 0xff00) == 0xff00 // ff00::/8
            }
        },
    }
}

static RESOLVING: AtomicUsize = AtomicUsize::new(0);

struct Resolving;

impl Drop for Resolving {
    fn drop(&mut self) {
        RESOLVING.fetch_sub(1, Ordering::SeqCst);
    }
}

// 해석기를 별도 스레드에서 한 번 부르고 마감까지만 기다린다(L10). 실패·시간 초과·스레드 상한이면 None
fn resolve_within(net: &Net, name: &str, port: u16, deadline: Instant) -> Option<Vec<SocketAddr>> {
    if RESOLVING.fetch_add(1, Ordering::SeqCst) >= MAX_RESOLVING {
        RESOLVING.fetch_sub(1, Ordering::SeqCst);
        return None;
    }
    let token = Resolving;
    let (tx, rx) = mpsc::channel();
    let (resolve, name) = (net.resolve.clone(), name.to_string());
    let spawned = thread::Builder::new().spawn(move || {
        let _token = token;
        let r = resolve(&name, port);
        let _ = tx.send(r);
    });
    if spawned.is_err() {
        return None;
    }
    let wait = deadline.saturating_duration_since(Instant::now());
    match rx.recv_timeout(wait) {
        Ok(Ok(v)) => Some(v),
        _ => None,
    }
}

fn same_ip(a: IpAddr, b: IpAddr) -> bool {
    a.to_canonical() == b.to_canonical()
}

/// 호스트 → 연결할 주소, 또는 거절. 해석은 deadline까지만 기다린다. 허용 목록 없음.
pub fn decide(host: &Host, port: u16, net: &Net, deadline: Instant) -> Decision {
    decide_with(host, port, net, &Allow::default(), deadline)
}

/// [CORE-4b] 허용 목록과 함께 판정한다. 목록의 이름은 내부·이 PC 주소로 풀려도 Allowed(M6),
/// 단 쓸모없는 주소(미지정·0/8·멀티캐스트·브로드캐스트)가 하나라도 있으면 Rebind(M7). 해석은 여전히 한 번(A11).
pub fn decide_with(host: &Host, port: u16, net: &Net, allow: &Allow, deadline: Instant) -> Decision {
    match host {
        Host::Ip(ip) => Decision::Connect(vec![SocketAddr::new(*ip, port)]),
        Host::Local => Decision::Connect(vec![SocketAddr::new(Ipv6Addr::LOCALHOST.into(), port), SocketAddr::new(Ipv4Addr::LOCALHOST.into(), port)]),
        Host::Name(name) => {
            let Some(addrs) = resolve_within(net, name, port, deadline) else {
                return Decision::Unreachable;
            };
            if addrs.is_empty() {
                return Decision::Unreachable;
            }
            if allow.matches(name) {
                if let Some(bad) = addrs.iter().map(SocketAddr::ip).find(|ip| useless(*ip)) {
                    return Decision::Rebind(bad);
                }
                return Decision::Allowed(addrs);
            }
            let own = (net.own_ips)();
            if let Some(bad) = addrs.iter().map(SocketAddr::ip).find(|ip| is_internal(*ip) || own.iter().any(|o| same_ip(*o, *ip))) {
                return Decision::Rebind(bad);
            }
            Decision::Connect(addrs)
        }
    }
}

/// 주소를 0.25초 간격으로 겹쳐 시도하고 먼저 붙은 연결과 그 주소를 돌려준다(L8). 늦게 붙은 연결은 버린다.
pub fn connect_staggered(addrs: &[SocketAddr], deadline: Instant) -> Option<(TcpStream, SocketAddr)> {
    let (tx, rx) = mpsc::channel::<(SocketAddr, io::Result<TcpStream>)>();
    let mut started = 0;
    let mut finished = 0;
    let mut next_at = Instant::now();
    loop {
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        if started < addrs.len() && now >= next_at {
            let a = addrs[started];
            let (tx, left) = (tx.clone(), deadline - now);
            started += 1;
            next_at = now + STAGGER;
            let spawned = thread::Builder::new().spawn(move || {
                let _ = tx.send((a, TcpStream::connect_timeout(&a, left)));
            });
            if spawned.is_err() {
                finished += 1;
            }
            continue;
        }
        if finished >= addrs.len() {
            return None;
        }
        let until = if started < addrs.len() { next_at.min(deadline) } else { deadline };
        match rx.recv_timeout(until.saturating_duration_since(now)) {
            Ok((a, Ok(s))) => return Some((s, a)),
            Ok((_, Err(_))) => {
                finished += 1;
                // 앞 시도가 실패했으면 다음 주소를 기다리지 않고 시작한다
                next_at = Instant::now();
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return None,
        }
    }
}

/// 이 PC 네트워크 인터페이스의 주소(L4). Windows: GetAdaptersAddresses. 그 밖의 OS는 아직 빈 목록(MAC 단계).
#[cfg(windows)]
fn interface_ips() -> Vec<IpAddr> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH};
    use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6, AF_UNSPEC, SOCKADDR_IN, SOCKADDR_IN6};
    const ERROR_BUFFER_OVERFLOW: u32 = 111;
    let mut size: u32 = 16 * 1024;
    for _ in 0..4 {
        // 8바이트 정렬 버퍼
        let mut buf: Vec<u64> = vec![0; (size as usize).div_ceil(8)];
        let first = buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH;
        let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
        // SAFETY: buf는 size 바이트 이상이고 호출이 끝날 때까지 살아 있다
        let r = unsafe { GetAdaptersAddresses(AF_UNSPEC as u32, flags, std::ptr::null(), first, &mut size) };
        if r == ERROR_BUFFER_OVERFLOW {
            continue;
        }
        if r != 0 {
            return Vec::new();
        }
        let mut out = Vec::new();
        let mut a = first;
        // SAFETY: 성공한 호출이 buf 안에 채운 연결 목록을 따라간다(Next가 null이면 끝)
        unsafe {
            while !a.is_null() {
                let mut u = (*a).FirstUnicastAddress;
                while !u.is_null() {
                    let sa = (*u).Address.lpSockaddr;
                    if !sa.is_null() {
                        if (*sa).sa_family == AF_INET {
                            let v4 = &*(sa as *const SOCKADDR_IN);
                            out.push(IpAddr::V4(Ipv4Addr::from(u32::from_be(v4.sin_addr.S_un.S_addr))));
                        } else if (*sa).sa_family == AF_INET6 {
                            let v6 = &*(sa as *const SOCKADDR_IN6);
                            out.push(IpAddr::V6(Ipv6Addr::from(v6.sin6_addr.u.Byte)));
                        }
                    }
                    u = (*u).Next;
                }
                a = (*a).Next;
            }
        }
        return out;
    }
    Vec::new()
}

#[cfg(not(windows))]
fn interface_ips() -> Vec<IpAddr> {
    Vec::new()
}
