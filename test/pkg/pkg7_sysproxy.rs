// [PKG-7] 시스템 프록시 판정 보강 — 새 동작(PKG 보고서 F4·F6, 결정 3)
// 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다. "없다" 단언 앞에 같은 테스트의 긍정 전제를 둔다(O30).
use sumun::core::sysproxy::{foreign_port, parse_list, points_to, targets, SysProxy};

fn on(server: &str) -> SysProxy {
    SysProxy { enable: true, server: server.to_string(), ..SysProxy::default() }
}

#[test]
fn whitespace_separated_scheme_list_is_read() {
    let sp = on("http=127.0.0.1:9 https=127.0.0.1:8080");
    assert_eq!(points_to(&sp, 8080), true, "공백으로 나눈 목록의 https 항목(F6)");
    let t = targets(&sp);
    assert_eq!(t.contains(&("127.0.0.1".to_string(), 8080)) && t.contains(&("127.0.0.1".to_string(), 9)), true, "두 항목 모두 대상: {t:?}");
    assert_eq!(parse_list("http=a:1\thttps=b:2  ftp=c:3"), vec![("a".to_string(), 1), ("b".to_string(), 2)], "탭·여러 공백, ftp는 무시");
}

#[test]
fn socks_without_port_defaults_to_1080() {
    assert_eq!(parse_list("socks=127.0.0.1"), vec![("127.0.0.1".to_string(), 1080)], "socks 항목 포트 없음 → 1080(F6)");
    assert_eq!(parse_list("socks5://localhost"), vec![("localhost".to_string(), 1080)], "socks5:// 앞머리 포트 없음 → 1080");
    assert_eq!(parse_list("http=127.0.0.1"), vec![("127.0.0.1".to_string(), 80)], "http는 그대로 80");
}

#[test]
fn foreign_port_warns_when_a_non_sumun_program_owns_the_pointed_port() {
    let v4 = on("127.0.0.1:8080");
    assert_eq!(foreign_port(&v4, Some(9000), &|_| (Some(false), None)), Some(8080), "127.0.0.1:8080을 sumun이 아닌 프로그램이 들음 → 경고(F4)");
    assert_eq!(foreign_port(&v4, Some(9000), &|_| (Some(true), Some(true))), None, "다른 sumun이 들음 → 경고 없음(W3)");
    assert_eq!(foreign_port(&v4, Some(9000), &|_| (None, None)), None, "아무도 안 들음 → 이 경고 아님(STALE 몫)");
    assert_eq!(foreign_port(&v4, Some(8080), &|_| (Some(false), None)), None, "이번 포트는 보지 않음(K31 HELD 몫)");
    let lh = on("localhost:8080");
    assert_eq!(foreign_port(&lh, Some(9000), &|_| (Some(true), Some(false))), Some(8080), "localhost는 ::1 쪽 남도 경고(F5 — 브라우저가 ::1부터 감)");
    let v6 = on("[::1]:8080");
    assert_eq!(foreign_port(&v6, Some(9000), &|_| (Some(false), None)), None, "[::1] 대상이면 127.0.0.1 쪽 주인은 상관없음");
    assert_eq!(foreign_port(&v6, Some(9000), &|_| (None, Some(false))), Some(8080), "[::1] 대상, ::1 쪽 남 → 경고");
}
