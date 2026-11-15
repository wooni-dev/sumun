//! [CORE-5b] 기록 필터: 호스트·메서드·상태 코드로 기록을 고른다(목표 문서 "호스트, 메서드, 상태 코드로 필터링").
//! 보기만 바꾼다 — 기록을 지우거나 바꾸지 않는다. 창 명령 연결과 입력 화면은 APP에서 한다(이번에는 Rust API만).
//! - 호스트(N9·P1): 앞뒤 공백을 떼고, 소문자·끝 점 하나 뗌. `*.x`는 x 아래 이름만(x 자신 아님 — 허용 목록 M1과 같음).
//!   IP는 값으로 비교한다(`[::1]` = `[0:0:0:0:0:0:0:1]` = `::1`). 포트는 보지 않는다. 이름 규칙은 요청 쪽 `dest::parse_host`와 같다.
//! - 기록 쪽 호스트: CONNECT는 대상 `호스트:포트`, 평문은 `http://` 뒤 authority. 꺼낼 수 없는 줄은 호스트 조건에 걸리지 않는다.
//! - 메서드(N11): 대소문자 무시. 상태(N10·P3): 목적지 응답 코드(status) 또는 프록시가 직접 보낸 코드(local).
//! - 입력 상한(P2): 호스트 255자, 메서드·상태 각 32개, 메서드 1~20자 토큰 글자, 상태 100~599. 넘거나 틀리면 오류(패닉 없음).
//! - 조건은 모두 맞아야 한다(AND). 빈 호스트·빈 목록은 조건 없음(U12 — 빈 필터는 전부).
use std::net::{IpAddr, Ipv6Addr};

use super::dest::{self, Host};
use super::flow::Flow;
use super::tunnel;

const MAX_HOST: usize = 255;
const MAX_LIST: usize = 32;
const MAX_METHOD: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilterError;

// 비교용 호스트: IP 값 또는 정규화한 이름
#[derive(Debug, Clone, PartialEq, Eq)]
enum Key {
    Ip(IpAddr),
    Name(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum HostPat {
    Exact(Key),
    /// `*.x` — x 아래 이름(점으로 끝나는 꼬리 ".x")
    Below(String),
}

/// 기본값 = 빈 필터(전부 보임)
#[derive(Debug, Clone, Default)]
pub struct Filter {
    host: Option<HostPat>,
    methods: Vec<String>,
    statuses: Vec<u16>,
}

// 호스트 글자(괄호 있는 v6·괄호 없는 v6·v4·이름) → Key
fn key(text: &str) -> Option<Key> {
    if text.contains(':') && !text.starts_with('[') {
        let v6: Ipv6Addr = text.parse().ok()?;
        return match dest::parse_host(&format!("[{v6}]"))? {
            Host::Ip(ip) => Some(Key::Ip(ip)),
            _ => None,
        };
    }
    match dest::parse_host(text)? {
        Host::Ip(ip) => Some(Key::Ip(ip)),
        // parse_host가 모양을 확인했다. localhost 이름들도 서로 구별하려고 이름은 글자에서 만든다
        _ => Some(Key::Name(text.strip_suffix('.').unwrap_or(text).to_ascii_lowercase())),
    }
}

fn tchar(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)
}

impl Filter {
    pub fn new(host: &str, methods: &[&str], statuses: &[i64]) -> Result<Filter, FilterError> {
        let h = host.trim_matches(|c: char| c.is_ascii_whitespace());
        if h.len() > MAX_HOST || methods.len() > MAX_LIST || statuses.len() > MAX_LIST {
            return Err(FilterError);
        }
        let host = if h.is_empty() {
            None
        } else if let Some(below) = h.strip_prefix("*.") {
            match key(below) {
                Some(Key::Name(n)) => Some(HostPat::Below(n)),
                _ => return Err(FilterError),
            }
        } else {
            Some(HostPat::Exact(key(h).ok_or(FilterError)?))
        };
        let mut ms = Vec::with_capacity(methods.len());
        for m in methods {
            if m.is_empty() || m.len() > MAX_METHOD || !m.bytes().all(tchar) {
                return Err(FilterError);
            }
            ms.push(m.to_ascii_uppercase());
        }
        let mut ss = Vec::with_capacity(statuses.len());
        for &s in statuses {
            if !(100..=599).contains(&s) {
                return Err(FilterError);
            }
            ss.push(s as u16);
        }
        Ok(Filter { host, methods: ms, statuses: ss })
    }

    pub fn matches(&self, f: &Flow) -> bool {
        if !self.methods.is_empty() && !self.methods.iter().any(|m| m.eq_ignore_ascii_case(&f.method)) {
            return false;
        }
        if !self.statuses.is_empty() && !self.statuses.iter().any(|&s| f.status == Some(s) || f.local == Some(s)) {
            return false;
        }
        match &self.host {
            None => true,
            Some(pat) => match (pat, flow_key(f)) {
                (HostPat::Exact(k), Some(fk)) => *k == fk,
                (HostPat::Below(x), Some(Key::Name(n))) => n.len() > x.len() + 1 && n.ends_with(x.as_str()) && n.as_bytes()[n.len() - x.len() - 1] == b'.',
                _ => false,
            },
        }
    }
}

// 기록 한 줄의 호스트. 꺼낼 수 없으면 None
fn flow_key(f: &Flow) -> Option<Key> {
    if f.method.eq_ignore_ascii_case("CONNECT") {
        let (h, _) = tunnel::parse_authority(&f.url)?;
        return key(&h);
    }
    let rest = f.url.get(..7).filter(|s| s.eq_ignore_ascii_case("http://")).map(|_| &f.url[7..])?;
    let auth = &rest[..rest.find(['/', '?']).unwrap_or(rest.len())];
    if auth.contains('@') {
        return None;
    }
    let host = if auth.starts_with('[') {
        &auth[..=auth.find(']')?]
    } else {
        match auth.rsplit_once(':') {
            Some((h, p)) if p.bytes().all(|b| b.is_ascii_digit()) => h,
            Some(_) => return None,
            None => auth,
        }
    };
    key(host)
}
