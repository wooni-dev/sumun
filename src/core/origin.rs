//! [APP-6] 프록시를 거친 다른 사이트 요청의 사설망 보호 판정(X15, 사례 docs/ai/app6-cases.md, 결정 Q1~Q10).
//! Chrome은 프록시를 거친 요청의 주소 공간을 프록시 주소로 정해 로컬망 보호를 끈다 [확인됨]. 그래서 프록시가 출처 머리로 판정한다.
//! - `foreign`: 이 요청이 "로컬이 아닌 출처"에서 왔는가. relay가 실제 연결 주소 중 내부 주소가 있을 때만 쓴다(Q7).
//!   Origin(있으면 — `null`은 로컬 아님), 없으면 Referer를 http(s) URL로 해석해 호스트를 `dest::parse_host`로 본다(Q4 — 앞부분 글자 비교 아님, V6).
//!   로컬 출처 = 루프백 IP·`localhost` 이름·이 PC 인터페이스 주소·목적지와 같은 호스트(Q3), 또는 설정 `crossSiteAllow`의 정확한 출처(Q6).
//!   출처 머리가 없으면 `Sec-Fetch-Site: cross-site`일 때만 로컬 아님(Q1 — 사설 IP 요청에는 Sec-Fetch가 없다 [확인됨], 출처도 없으면 막을 수 없음 V2).
//!   같은 머리가 두 개 이상이거나 Sec-Fetch-Site 값을 모르면 로컬 아님(V12). GET 최상위 문서 이동은 예외(Q5 — OAuth 콜백).
//! - `embedded_internal`: v4 매핑·호환·NAT64 IPv6가 품은 v4가 내부 주소(Q10 — Chrome이 Sec-Fetch를 붙이지 않는 표기, V3).
//! - `origin_key`: 출처를 `scheme://host:port`로(설정 항목과 요청 머리가 같은 함수).
use std::net::{IpAddr, Ipv4Addr};

use super::allow::Allow;
use super::dest::{is_internal, parse_host, Host};

fn values<'a>(headers: &'a [(String, Vec<u8>)], name: &str) -> Vec<&'a [u8]> {
    headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_slice()).collect()
}

// 앞뒤 공백을 뗀 ASCII 글자(아니면 None)
fn text(v: &[u8]) -> Option<&str> {
    let s = std::str::from_utf8(v).ok()?.trim_matches(|c| c == ' ' || c == '\t');
    s.is_ascii().then_some(s)
}

// 머리가 정확히 하나일 때 그 값(소문자)
fn one(headers: &[(String, Vec<u8>)], name: &str) -> Option<String> {
    let v = values(headers, name);
    if v.len() != 1 {
        return None;
    }
    text(v[0]).map(str::to_ascii_lowercase)
}

// http(s) URL → (정규화한 출처, 호스트, 권한 뒤 나머지). userinfo·모르는 스킴·틀린 포트는 None
fn parse_origin(t: &str) -> Option<(String, Host, &str)> {
    let (scheme, rest) = t.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default = match scheme.as_str() {
        "http" => 80,
        "https" => 443,
        _ => return None,
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (auth, tail) = rest.split_at(end);
    if auth.is_empty() || auth.contains('@') {
        return None;
    }
    let (host_text, port_text) = if auth.starts_with('[') {
        let close = auth.find(']')?;
        auth.split_at(close + 1)
    } else {
        match auth.rfind(':') {
            Some(i) => auth.split_at(i),
            None => (auth, ""),
        }
    };
    let port: u16 = if port_text.is_empty() {
        default
    } else {
        let p = port_text.strip_prefix(':')?;
        if p.is_empty() || p.len() > 5 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        p.parse().ok()?
    };
    let host = parse_host(host_text)?;
    let lower = host_text.to_ascii_lowercase();
    let name = lower.strip_suffix('.').unwrap_or(&lower);
    Some((format!("{scheme}://{name}:{port}"), host, tail))
}

/// 출처 글자 → `scheme://host:port`(소문자, 끝 점 뗌, 기본 포트 채움). 경로가 붙어 있어도 된다(Referer).
pub fn origin_key(t: &str) -> Option<String> {
    parse_origin(t).map(|(k, _, _)| k)
}

/// 설정 항목용: 경로 없이 출처만(끝 `/` 하나는 허용)
pub(crate) fn exact_origin_key(t: &str) -> Option<String> {
    let (k, _, tail) = parse_origin(t)?;
    (tail.is_empty() || tail == "/").then_some(k)
}

fn local(host: &Host, dest: &Host, own: &[IpAddr]) -> bool {
    let near = match host {
        Host::Local => true,
        Host::Ip(ip) => {
            let c = ip.to_canonical();
            c.is_loopback() || own.contains(ip) || own.contains(&c)
        }
        Host::Name(_) => false,
    };
    near || host == dest
}

/// 이 요청이 로컬이 아닌 출처(다른 사이트)에서 왔는가. `dest`는 요청한 목적지 호스트, `own`은 이 PC 인터페이스 주소.
pub fn foreign(headers: &[(String, Vec<u8>)], method: &str, dest: &Host, own: &[IpAddr], allow: &Allow) -> bool {
    let origin = values(headers, "origin");
    let referer = values(headers, "referer");
    let site = values(headers, "sec-fetch-site");
    if origin.len() > 1 || referer.len() > 1 || site.len() > 1 {
        return true;
    }
    let site = match site.first() {
        None => None,
        Some(v) => match text(v).map(str::to_ascii_lowercase) {
            Some(s) if matches!(s.as_str(), "cross-site" | "same-site" | "same-origin" | "none") => Some(s),
            _ => return true,
        },
    };
    if method == "GET" && one(headers, "sec-fetch-mode").as_deref() == Some("navigate") && one(headers, "sec-fetch-dest").as_deref() == Some("document") {
        return false;
    }
    match origin.first().or(referer.first()) {
        Some(v) => {
            let Some((key, host, _)) = text(v).and_then(parse_origin) else {
                return true;
            };
            !(local(&host, dest, own) || allow.allows_origin(&key))
        }
        None => site.as_deref() == Some("cross-site"),
    }
}

/// v4 매핑(`::ffff:a.b.c.d`)·호환(`::a.b.c.d`)·NAT64(`64:ff9b::/96`) IPv6가 품은 v4가 내부 주소인가. `::`·`::1`은 아니다.
pub fn embedded_internal(ip: IpAddr) -> bool {
    let IpAddr::V6(a) = ip else {
        return false;
    };
    if a.is_loopback() || a.is_unspecified() {
        return false;
    }
    let s = a.segments();
    let tail = Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8);
    let embedded = a.to_ipv4_mapped().or_else(|| (s[..6] == [0; 6] || (s[0] == 0x64 && s[1] == 0xff9b && s[2..6] == [0; 4])).then_some(tail));
    embedded.is_some_and(|v| is_internal(IpAddr::V4(v)))
}
