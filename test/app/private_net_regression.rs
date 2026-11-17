// [APP-6] 회귀 — 사설망 보호를 넣어도 막으면 안 되는 흐름(Y-a~Y-n)과 그대로인 CONNECT(Q2)·리바인딩·설정
// 사례: docs/ai/app6-cases.md. 판정 함수가 "막지 않음"을 돌려야 하는 경우와 프록시에서 200인 경우.
use std::net::IpAddr;

use sumun::core::allow::{Allow, Settings};
use sumun::core::dest::{parse_host, Host};
use sumun::core::origin::foreign;

use super::_proxy::{connect, dest, last, proxy, req};

fn h(pairs: &[(&str, &str)]) -> Vec<(String, Vec<u8>)> {
    pairs.iter().map(|(n, v)| (n.to_string(), v.as_bytes().to_vec())).collect()
}

fn host(s: &str) -> Host {
    parse_host(s).expect("호스트 글자")
}

fn own() -> Vec<IpAddr> {
    vec!["192.168.1.50".parse().unwrap()]
}

fn f(dest: &str, method: &str, pairs: &[(&str, &str)]) -> bool {
    foreign(&h(pairs), method, &host(dest), &own(), &Allow::default())
}

#[test]
fn y_local_flows_are_not_foreign() {
    let cases: Vec<(&str, &str, &str, Vec<(&str, &str)>)> = vec![
        ("Y-d curl·npm -x", "127.0.0.1", "GET", vec![]),
        ("Y-b 주소창", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "none"), ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "document")]),
        ("Y-b 하위 요청", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "same-origin"), ("Referer", "http://127.0.0.1:8000/")]),
        ("Y-a fetch", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://localhost:5173"), ("Referer", "http://localhost:5173/")]),
        ("Y-a POST JSON", "127.0.0.1", "POST", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://localhost:5173")]),
        ("Y-a OPTIONS", "127.0.0.1", "OPTIONS", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://localhost:5173")]),
        ("Y-a img(Referer만)", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Referer", "http://localhost:5173/page")]),
        ("Y-a 대소문자·끝 점", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://LOCALHOST.:5173")]),
        ("Y-a *.localhost", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://app.localhost:5173")]),
        ("Y-a 127.0.0.1 출처", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "same-site"), ("Origin", "http://127.0.0.1:3000")]),
        ("Y-a 127/8 출처", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://127.0.0.2:3000")]),
        ("Y-a [::1] 출처", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://[::1]:3000")]),
        ("Y-a https localhost", "localhost", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "https://localhost:3000")]),
        ("Y-c 공유기 하위 요청(Referer 자기 자신)", "192.168.0.1", "GET", vec![("Referer", "http://192.168.0.1/")]),
        ("Y-c 주소창 사설 IP", "192.168.0.1", "GET", vec![("Upgrade-Insecure-Requests", "1")]),
        ("Y-e 이 PC LAN IP 개발 서버", "127.0.0.1", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Origin", "http://192.168.1.50:3000")]),
        ("Y-g OAuth 콜백(최상위 GET 이동)", "localhost", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "document"), ("Referer", "https://accounts.google.com/")]),
        ("Y-g OAuth 콜백(Referer 없음)", "localhost", "GET", vec![("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "document")]),
    ];
    for (name, d, m, c) in &cases {
        assert_eq!(f(d, m, c), false, "{name}: {c:?}");
    }
}

#[test]
fn y_d_y_a_q2_proxy_still_passes_local_flows_and_connect() {
    let p = proxy();
    let d = dest();
    let url = format!("http://127.0.0.1:{}/", d.port);
    assert_eq!(req(p.port, "GET", &url, &[]).status, 200, "Y-d curl 모양");
    assert_eq!(req(p.port, "POST", &url, &[("Sec-Fetch-Site", "cross-site"), ("Origin", "http://localhost:5173")]).status, 200, "Y-a");
    assert_eq!(req(p.port, "GET", &url, &[("Sec-Fetch-Site", "none")]).status, 200, "Y-b");
    assert_eq!(req(p.port, "GET", &format!("http://[::1]:{}/", d.port), &[]).status, 502, "[::1]은 판정 그대로(목적지는 v4에만 — 연결 실패 502)");
    let c = connect(p.port, &format!("127.0.0.1:{}", d.port));
    assert_eq!(c.status, 200, "Q2 CONNECT 127.0.0.1은 그대로: {}", c.raw);
    assert_eq!(d.count(), 4, "목적지 연결 4(평문 3 + CONNECT 1)");
}

#[test]
fn y_rebind_stays_rebind_even_with_local_origin() {
    let p = proxy();
    let d = dest();
    let r = req(p.port, "GET", &format!("http://rebind.test:{}/", d.port), &[("Origin", "http://localhost:5173")]);
    assert_eq!(r.status, 403);
    assert_eq!(last(&p).error.as_deref(), Some("rebind"), "리바인딩 판정이 먼저");
}

#[test]
fn y_n_allow_only_settings_parse_and_status_unchanged() {
    let a = Allow::parse(br#"{"allow": ["myapp.test", "*.nip.io"]}"#).expect("allow만 있는 설정");
    assert_eq!(a.matches("myapp.test"), true);
    assert_eq!(Settings::Loaded(a).status(), "허용 이름 2개");
    assert_eq!(Allow::parse(br#"{"crossSiteAllow": []}"#).is_err(), true, "allow는 지금처럼 필수");
}
