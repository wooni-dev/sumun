// [APP-6] 출처 판정(origin::foreign)·v4를 품은 v6(embedded_internal)·허용 출처(crossSiteAllow) — 새 동작
// 사례: docs/ai/app6-cases.md (V·Y·Q 번호). Chrome이 실제로 보내는 머리 모양은 같은 문서 0절.
// 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다(실행기의 실패 유형 판정).
use std::net::IpAddr;

use sumun::core::allow::{Allow, Settings};
use sumun::core::dest::{parse_host, Host};
use sumun::core::origin::{embedded_internal, foreign, origin_key};

fn h(pairs: &[(&str, &str)]) -> Vec<(String, Vec<u8>)> {
    pairs.iter().map(|(n, v)| (n.to_string(), v.as_bytes().to_vec())).collect()
}

fn host(s: &str) -> Host {
    parse_host(s).expect("호스트 글자")
}

fn own() -> Vec<IpAddr> {
    vec!["192.168.1.50".parse().unwrap()]
}

fn none() -> Allow {
    Allow::default()
}

fn figma() -> Allow {
    Allow::parse(br#"{"allow": [], "crossSiteAllow": ["https://www.figma.com"]}"#).expect("설정 해석")
}

// GET, 목적지 127.0.0.1
fn f(pairs: &[(&str, &str)]) -> bool {
    foreign(&h(pairs), "GET", &host("127.0.0.1"), &own(), &none())
}

#[test]
fn v1_v5_v10_q1_public_or_null_origin_or_crosssite_without_origin_is_foreign() {
    let cases: Vec<(&str, Vec<(&str, &str)>)> = vec![
        ("no-referrer GET: cross-site만(APP-T /blocked)", vec![("Sec-Fetch-Site", "cross-site")]),
        ("V1 사설 IP 요청 모양: Sec-Fetch 없음 + 공개 Referer", vec![("Referer", "http://evil.example/")]),
        ("V1 POST 모양: Sec-Fetch 없음 + 공개 Origin", vec![("Origin", "http://evil.example"), ("Referer", "http://evil.example/")]),
        ("cross-site + 공개 Referer", vec![("Sec-Fetch-Site", "cross-site"), ("Referer", "https://evil.example/page?q=1")]),
        ("V5 Origin null", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "null")]),
        ("V5 Origin null(Sec-Fetch 없음)", vec![("Origin", "null")]),
        ("V10 리다이렉트: cross-site + 공개 Referer", vec![("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "no-cors"), ("Referer", "http://evil.example/redir")]),
    ];
    for (name, c) in &cases {
        assert_eq!(f(c), true, "{name}: {c:?}");
    }
}

#[test]
fn v6_prefix_lookalike_origins_are_foreign() {
    for o in ["http://127.0.0.1.evil.com", "http://localhost.evil.com", "http://localhost:5173.evil.com", "http://127.0.0.1.nip.io", "http://user@localhost:5173", "javascript:alert(1)", "localhost:5173", "ftp://localhost", "http://", "garbage"] {
        assert_eq!(f(&[("Sec-Fetch-Site", "cross-site"), ("Origin", o)]), true, "Origin {o}");
        assert_eq!(f(&[("Referer", o)]), true, "Referer {o}");
    }
}

#[test]
fn v7_q3_private_origin_that_is_not_this_pc_nor_dest_is_foreign() {
    assert_eq!(f(&[("Sec-Fetch-Site", "cross-site"), ("Origin", "http://192.168.0.1")]), true, "공유기 페이지 → 127.0.0.1");
    assert_eq!(f(&[("Referer", "http://10.0.0.7:8080/")]), true, "LAN 기기 → 127.0.0.1");
    // 목적지가 사설 IP여도 출처가 다른 사설 IP면 다른 사이트
    assert_eq!(foreign(&h(&[("Referer", "http://192.168.0.9/")]), "GET", &host("192.168.0.1"), &own(), &none()), true, "다른 LAN 기기 → 공유기");
}

#[test]
fn v9_v15_post_navigation_and_preflight_are_foreign() {
    let nav_post = h(&[("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "document"), ("Origin", "http://evil.example")]);
    assert_eq!(foreign(&nav_post, "POST", &host("127.0.0.1"), &own(), &none()), true, "폼 POST 이동");
    let pre = h(&[("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "cors"), ("Origin", "http://evil.example"), ("Access-Control-Request-Method", "PUT")]);
    assert_eq!(foreign(&pre, "OPTIONS", &host("127.0.0.1"), &own(), &none()), true, "프리플라이트");
    let iframe = h(&[("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "iframe"), ("Referer", "http://evil.example/")]);
    assert_eq!(foreign(&iframe, "GET", &host("127.0.0.1"), &own(), &none()), true, "iframe 이동은 예외 아님");
}

#[test]
fn v12_header_variants_fail_closed_and_names_are_case_insensitive() {
    assert_eq!(f(&[("ORIGIN", "http://evil.example")]), true, "이름 대소문자");
    assert_eq!(f(&[("sec-fetch-site", "Cross-Site")]), true, "값 대소문자");
    assert_eq!(f(&[("Origin", "http://localhost:5173"), ("Origin", "http://evil.example")]), true, "Origin 두 개");
    assert_eq!(f(&[("Referer", "http://localhost:5173/"), ("Referer", "http://evil.example/")]), true, "Referer 두 개");
    assert_eq!(f(&[("Sec-Fetch-Site", "none"), ("Sec-Fetch-Site", "cross-site")]), true, "Sec-Fetch-Site 두 개");
    assert_eq!(f(&[("Sec-Fetch-Site", "same-origin, cross-site")]), true, "쉼표로 이은 값");
    assert_eq!(f(&[("Sec-Fetch-Site", "whatever")]), true, "모르는 값");
}

#[test]
fn q6_v14_cross_site_allow_is_exact_origin() {
    let o = |origin: &str| foreign(&h(&[("Sec-Fetch-Site", "cross-site"), ("Origin", origin)]), "POST", &host("127.0.0.1"), &own(), &figma());
    assert_eq!(o("https://www.figma.com"), false, "허용한 출처");
    assert_eq!(o("HTTPS://WWW.FIGMA.COM:443"), false, "같은 출처(대소문자·기본 포트)");
    assert_eq!(foreign(&h(&[("Referer", "https://www.figma.com/file/x?y=1")]), "GET", &host("127.0.0.1"), &own(), &figma()), false, "Referer의 출처");
    assert_eq!(o("https://www.figma.com:8443"), true, "포트 다름");
    assert_eq!(o("http://www.figma.com"), true, "스킴 다름");
    assert_eq!(o("https://evil.figma.com"), true, "하위 이름");
    assert_eq!(o("https://www.figma.com.evil.example"), true, "앞부분만 같음");
    // 허용 없으면 같은 출처도 막힘(긍정 전제)
    assert_eq!(foreign(&h(&[("Sec-Fetch-Site", "cross-site"), ("Origin", "https://www.figma.com")]), "POST", &host("127.0.0.1"), &own(), &none()), true, "허용 없음");
}

#[test]
fn q6_v14_cross_site_allow_entries_are_strict_and_status_counts_them() {
    for bad in ["*", "https://*.github.io", "www.figma.com", "ftp://www.figma.com", "https://www.figma.com/path", "https://www.figma.com/?x", "https://user@www.figma.com", "https://127.0.0.1.nip.io:99999", "null", ""] {
        let text = format!(r#"{{"allow": [], "crossSiteAllow": ["https://ok.example", {}]}}"#, serde_json_string(bad));
        assert_eq!(Allow::parse(text.as_bytes()).is_err(), true, "틀린 항목이면 파일 전체 거절: {bad}");
    }
    assert_eq!(Allow::parse(br#"{"allow": [], "crossSiteAllow": "https://www.figma.com"}"#).is_err(), true, "목록이 아님");
    let a = Allow::parse(br#"{"allow": ["myapp.test"], "crossSiteAllow": ["https://www.figma.com", "http://localhost:8080", "https://www.figma.com/"]}"#).expect("바른 설정");
    assert_eq!(a.allows_origin(&origin_key("https://www.figma.com").unwrap_or_default()), true, "허용 출처");
    assert_eq!(Settings::Loaded(a).status(), "허용 이름 1개 · 허용 출처 2개");
}

fn serde_json_string(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

#[test]
fn q4_origin_key_normalizes_scheme_host_port() {
    assert_eq!(origin_key("https://www.figma.com"), Some("https://www.figma.com:443".to_string()));
    assert_eq!(origin_key("HTTP://LocalHost:5173/app?x#y"), Some("http://localhost:5173".to_string()));
    assert_eq!(origin_key("http://[::1]:3000/"), Some("http://[::1]:3000".to_string()));
    assert_eq!(origin_key("http://example.com./"), Some("http://example.com:80".to_string()));
    assert_eq!(origin_key("http://evil@localhost/"), None);
    assert_eq!(origin_key("null"), None);
}

#[test]
fn q10_v3_v4_embedded_in_v6_is_internal() {
    for s in ["::ffff:127.0.0.1", "::127.0.0.1", "64:ff9b::7f00:1", "::ffff:192.168.1.1", "::ffff:10.0.0.1", "64:ff9b::a9fe:a9fe"] {
        assert_eq!(embedded_internal(s.parse().unwrap()), true, "{s}");
    }
    for s in ["::1", "::", "::ffff:8.8.8.8", "64:ff9b::808:808", "2001:db8::1", "fe80::1", "127.0.0.1", "192.168.1.1"] {
        assert_eq!(embedded_internal(s.parse().unwrap()), false, "{s}");
    }
}
