// [APP-6] 프록시 단위: 다른 사이트에서 온 요청이 내부 주소로 가면 연결 전에 고정 403 + 기록 private-net — 새 동작
// 사례: docs/ai/app6-cases.md (V1·V3·V8·V13·V15·Q6~Q10). 도우미는 _proxy.rs.
use super::_proxy::{connect, dest, last, proxy, proxy_with, req};

const EVIL: (&str, &str) = ("Referer", "http://evil.example/");

#[test]
fn v1_q7_q8_q9_public_referer_to_127_is_403_before_connect_and_logged() {
    let p = proxy();
    let d = dest();
    let url = format!("http://127.0.0.1:{}/x", d.port);
    // 긍정 전제: 출처 머리가 없으면 닿는다
    assert_eq!(req(p.port, "GET", &url, &[]).status, 200, "전제: curl 모양 200");
    assert_eq!(d.count(), 1);
    let r = req(p.port, "GET", &url, &[EVIL]);
    assert_eq!(r.status, 403, "공개 Referer → 403: {}", r.raw);
    assert_eq!(r.raw.to_ascii_lowercase().contains("access-control-"), false, "CORS 머리 없음");
    assert_eq!(d.count(), 1, "목적지 연결 늘지 않음");
    let f = last(&p);
    assert_eq!(f.error.as_deref(), Some("private-net"), "기록 이유: {f:?}");
    assert_eq!(f.blocked.as_deref(), Some("127.0.0.1"), "막힌 주소 = 목적지 IP");
    assert_eq!(format!("{f:?}").contains("evil.example"), false, "출처 글자는 기록하지 않음");
}

#[test]
fn appt_v15_crosssite_without_origin_and_preflight_are_403() {
    let p = proxy();
    let d = dest();
    let url = format!("http://127.0.0.1:{}/", d.port);
    assert_eq!(req(p.port, "GET", &url, &[("Sec-Fetch-Site", "cross-site")]).status, 403, "no-referrer 교차 사이트");
    let pre = req(p.port, "OPTIONS", &url, &[("Sec-Fetch-Site", "cross-site"), ("Origin", "http://evil.example"), ("Access-Control-Request-Method", "PUT")]);
    assert_eq!(pre.status, 403, "프리플라이트: {}", pre.raw);
    assert_eq!(pre.raw.to_ascii_lowercase().contains("access-control-"), false, "CORS 머리 없음");
    assert_eq!(d.count(), 0, "목적지 연결 0");
    assert_eq!(req(p.port, "GET", &url, &[("Sec-Fetch-Site", "same-origin")]).status, 200, "긍정 전제: same-origin 200");
}

#[test]
fn v8_q7_localhost_name_and_allowed_name_use_actual_address() {
    let p = proxy();
    let d = dest();
    let r = req(p.port, "GET", &format!("http://localhost:{}/", d.port), &[EVIL]);
    assert_eq!(r.status, 403, "localhost 이름: {}", r.raw);
    assert_eq!(last(&p).error.as_deref(), Some("private-net"));
    let r = req(p.port, "GET", &format!("http://allowed.test:{}/", d.port), &[EVIL]);
    assert_eq!(r.status, 403, "리바인딩 허용 이름도 실제 주소가 내부: {}", r.raw);
    assert_eq!(last(&p).error.as_deref(), Some("private-net"));
    assert_eq!(d.count(), 0, "목적지 연결 0");
    assert_eq!(req(p.port, "GET", &format!("http://allowed.test:{}/", d.port), &[]).status, 200, "긍정 전제: 출처 없으면 허용 이름 200");
}

#[test]
fn v13_closed_port_answers_same_403_not_502() {
    let p = proxy();
    let closed = {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let url = format!("http://127.0.0.1:{closed}/");
    assert_eq!(req(p.port, "GET", &url, &[]).status, 502, "전제: 닫힌 포트는 502");
    assert_eq!(req(p.port, "GET", &url, &[EVIL]).status, 403, "다른 사이트에서는 열림 여부와 상관없이 403");
}

#[test]
fn q10_v3_v4_embedded_v6_literal_is_403_plain_and_connect() {
    let p = proxy();
    let d = dest();
    let r = req(p.port, "GET", &format!("http://[::ffff:127.0.0.1]:{}/", d.port), &[]);
    assert_eq!(r.status, 403, "평문 [::ffff:127.0.0.1]: {}", r.raw);
    assert_eq!(last(&p).error.as_deref(), Some("private-net"));
    let r = connect(p.port, &format!("[::ffff:7f00:1]:{}", d.port));
    assert_eq!(r.status, 403, "CONNECT [::ffff:7f00:1]: {}", r.raw);
    assert_eq!(last(&p).error.as_deref(), Some("private-net"));
    let r = req(p.port, "GET", &format!("http://[64:ff9b::7f00:1]:{}/", d.port), &[]);
    assert_eq!(r.status, 403, "NAT64: {}", r.raw);
}

#[test]
fn q6_cross_site_allow_lets_exact_origin_through() {
    let p = proxy_with(br#"{"allow": [], "crossSiteAllow": ["https://www.figma.com"]}"#);
    let d = dest();
    let url = format!("http://127.0.0.1:{}/font", d.port);
    let r = req(p.port, "POST", &url, &[("Sec-Fetch-Site", "cross-site"), ("Origin", "https://www.figma.com")]);
    assert_eq!(r.status, 200, "허용 출처: {}", r.raw);
    assert_eq!(d.count(), 1);
    let r = req(p.port, "POST", &url, &[("Sec-Fetch-Site", "cross-site"), ("Origin", "https://evil.example")]);
    assert_eq!(r.status, 403, "다른 출처: {}", r.raw);
    assert_eq!(d.count(), 1);
}
