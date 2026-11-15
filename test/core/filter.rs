// [CORE-5b] 기록 필터 단위 — 새 동작 (core5-cases.md V16·U9·U12, 결정 N9·N11·P1·P2)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use sumun::core::filter::Filter;
use sumun::core::flow::{Flow, FlowLog};

fn flow(method: &str, url: &str) -> Flow {
    let log = FlowLog::new();
    log.push(method, url, Some(200), None);
    log.since(0).into_iter().next().unwrap_or_else(|| unreachable!())
}

fn host(h: &str) -> Option<Filter> {
    Filter::new(h, &[], &[]).ok()
}

fn hits(f: &Option<Filter>, method: &str, url: &str) -> bool {
    f.as_ref().is_some_and(|f| f.matches(&flow(method, url)))
}

#[test]
fn v16_u9_host_spellings_give_same_result_across_plain_and_connect() {
    for text in ["example.com", "Example.COM.", "  example.com  "] {
        let f = host(text);
        assert_eq!(f.is_some(), true, "필터 {text:?} 받음");
        for (m, u) in [("GET", "http://Example.COM.:80/x"), ("GET", "http://example.com:8080/"), ("CONNECT", "EXAMPLE.com:443"), ("POST", "http://example.com/?q=1")] {
            assert_eq!(hits(&f, m, u), true, "{text:?}가 {m} {u}에 걸림");
        }
        for (m, u) in [("GET", "http://a.example.com/"), ("GET", "http://example.com.evil.test/"), ("GET", "http://notexample.com/"), ("CONNECT", "example.org:443")] {
            assert_eq!(hits(&f, m, u), false, "{text:?}가 {m} {u}에 안 걸림");
        }
    }
}

#[test]
fn n9_wildcard_matches_names_below_only() {
    let f = host("*.example.com");
    assert_eq!(f.is_some(), true, "*.example.com 받음");
    for (m, u) in [("GET", "http://a.example.com/"), ("GET", "http://B.A.Example.com.:8080/x"), ("CONNECT", "x.example.com:443")] {
        assert_eq!(hits(&f, m, u), true, "{m} {u} 걸림");
    }
    for (m, u) in [("GET", "http://example.com/"), ("GET", "http://evilexample.com/"), ("CONNECT", "example.com.evil.test:443")] {
        assert_eq!(hits(&f, m, u), false, "{m} {u} 안 걸림");
    }
}

#[test]
fn v16_ip_hosts_compare_by_value_not_text() {
    for text in ["[::1]", "::1", "[0:0:0:0:0:0:0:1]"] {
        let f = host(text);
        assert_eq!(f.is_some(), true, "필터 {text:?} 받음");
        assert_eq!(hits(&f, "GET", "http://[0:0:0:0:0:0:0:1]:3000/"), true, "{text:?} ↔ 긴 표기");
        assert_eq!(hits(&f, "GET", "http://[::1]:3000/"), true, "{text:?} ↔ 짧은 표기");
        assert_eq!(hits(&f, "CONNECT", "[::1]:443"), true, "{text:?} ↔ CONNECT");
        assert_eq!(hits(&f, "GET", "http://localhost:3000/"), false, "{text:?}는 localhost 이름과 다름");
    }
    let v4 = host("127.0.0.1");
    assert_eq!(hits(&v4, "GET", "http://127.0.0.1:3000/"), true);
    assert_eq!(hits(&v4, "CONNECT", "127.0.0.1:443"), true);
    assert_eq!(hits(&v4, "GET", "http://127.0.0.2:3000/"), false);
}

#[test]
fn v16_localhost_names_stay_distinct() {
    let l = host("localhost");
    assert_eq!(hits(&l, "GET", "http://localhost:3000/"), true);
    assert_eq!(hits(&l, "GET", "http://app.localhost:3000/"), false);
    let a = host("app.localhost");
    assert_eq!(hits(&a, "GET", "http://App.Localhost:3000/"), true);
    assert_eq!(hits(&a, "GET", "http://localhost:3000/"), false);
    let w = host("*.localhost");
    assert_eq!(hits(&w, "GET", "http://app.localhost:3000/"), true);
    assert_eq!(hits(&w, "GET", "http://localhost:3000/"), false);
}

#[test]
fn v16_u12_rows_without_host_do_not_match_host_filter_and_empty_filter_matches_all() {
    let odd = [("", ""), ("GET", "/x"), ("CONNECT", "<svg/onload=alert(1)>:443"), ("GET", "http://"), ("GET", "http://[::1/"), ("GET", "http://카페.test/"), ("CONNECT", "a.test")];
    let f = host("a.test");
    assert_eq!(f.is_some(), true);
    for (m, u) in odd {
        assert_eq!(hits(&f, m, u), false, "호스트를 꺼낼 수 없는 줄 {m:?} {u:?}은 안 걸림");
    }
    let all = Filter::new("", &[], &[]);
    assert_eq!(all.is_ok(), true, "빈 필터 받음");
    let all = all.ok();
    for (m, u) in odd.iter().chain([("GET", "http://a.test/")].iter()) {
        assert_eq!(hits(&all, m, u), true, "빈 필터는 {m:?} {u:?}도 보여 줌(U12)");
    }
}

#[test]
fn n11_methods_ignore_case_and_any_listed_method_matches() {
    let g = Filter::new("", &["get"], &[]).ok();
    assert_eq!(hits(&g, "GET", "http://a.test/"), true);
    assert_eq!(hits(&g, "POST", "http://a.test/"), false);
    let gp = Filter::new("", &["GET", "post"], &[]).ok();
    assert_eq!(hits(&gp, "POST", "http://a.test/"), true);
    assert_eq!(hits(&gp, "CONNECT", "a.test:443"), false);
    let c = Filter::new("", &["connect"], &[]).ok();
    assert_eq!(hits(&c, "CONNECT", "a.test:443"), true);
}

#[test]
fn n10_status_filter_matches_destination_status_or_proxy_sent_code() {
    let log = FlowLog::new();
    let ok = log.push("GET", "http://a.test/ok", Some(200), None);
    let nf = log.push("GET", "http://a.test/nf", Some(404), None);
    let bad = log.push("GET", "http://a.test/bad", None, Some("unreachable"));
    log.set_local(bad, 502);
    let rows = log.since(0);
    let get = |id: u64| rows.iter().find(|f| f.id == id).cloned().unwrap_or_else(|| unreachable!());
    assert_eq!(get(bad).local, Some(502), "프록시가 보낸 코드가 기록에 따로 남음");
    assert_eq!(get(bad).status, None, "목적지 응답 코드와 구별");
    let s200 = Filter::new("", &[], &[200]).ok();
    let s502 = Filter::new("", &[], &[502]).ok();
    let s404_502 = Filter::new("", &[], &[404, 502]).ok();
    assert_eq!(s200.as_ref().is_some_and(|f| f.matches(&get(ok)) && !f.matches(&get(nf)) && !f.matches(&get(bad))), true, "200 필터");
    assert_eq!(s502.as_ref().is_some_and(|f| f.matches(&get(bad)) && !f.matches(&get(ok))), true, "502 필터에 프록시가 보낸 502 줄");
    assert_eq!(s404_502.as_ref().is_some_and(|f| f.matches(&get(nf)) && f.matches(&get(bad)) && !f.matches(&get(ok))), true, "여러 상태는 하나만 맞아도");
}

#[test]
fn conditions_combine_with_and() {
    let f = Filter::new("a.test", &["GET"], &[200]).ok();
    let log = FlowLog::new();
    log.push("GET", "http://a.test/1", Some(200), None);
    log.push("POST", "http://a.test/2", Some(200), None);
    log.push("GET", "http://b.test/3", Some(200), None);
    log.push("GET", "http://a.test/4", Some(500), None);
    let hit: Vec<String> = log.since(0).into_iter().filter(|x| f.as_ref().is_some_and(|f| f.matches(x))).map(|x| x.url).collect();
    assert_eq!(hit, vec!["http://a.test/1".to_string()], "호스트·메서드·상태 모두 맞는 줄만");
}

#[test]
fn p2_bad_inputs_are_errors_not_panics() {
    let long = "a".repeat(1024 * 1024);
    let many: Vec<String> = (0..33).map(|i| format!("M{i}")).collect();
    let many_ref: Vec<&str> = many.iter().map(String::as_str).collect();
    let statuses: Vec<i64> = (100..133).collect();
    let bad_hosts = [long.as_str(), "카페.test", "a b", "*", "a.*.com", "*.", "**.a.com", "a..b", "http://a.test/", "a.test:80", "[::1", "0.0.0.0"];
    for h in bad_hosts {
        assert_eq!(Filter::new(h, &[], &[]).is_err(), true, "호스트 {:?} 오류", &h[..h.len().min(20)]);
    }
    for m in ["", "G ET", "GET\r\n", "ABCDEFGHIJKLMNOPQRSTU", "겟"] {
        assert_eq!(Filter::new("", &[m], &[]).is_err(), true, "메서드 {m:?} 오류");
    }
    assert_eq!(Filter::new("", &many_ref, &[]).is_err(), true, "메서드 33개 오류");
    for s in [0i64, 1, 99, 600, 1000, -1, 65536, i64::MAX] {
        assert_eq!(Filter::new("", &[], &[s]).is_err(), true, "상태 {s} 오류");
    }
    assert_eq!(Filter::new("", &[], &statuses).is_err(), true, "상태 33개 오류");
    // 긍정 전제: 경계 안의 입력은 받는다
    let ok_many: Vec<&str> = many_ref[..32].to_vec();
    assert_eq!(Filter::new(&"a".repeat(63), &ok_many, &statuses[..32]).is_ok(), true, "메서드·상태 32개, 짧은 이름 받음");
    assert_eq!(Filter::new("", &["M-SEARCH", "PROPFIND"], &[100, 599]).is_ok(), true, "토큰 메서드·경계 상태 받음");
}
