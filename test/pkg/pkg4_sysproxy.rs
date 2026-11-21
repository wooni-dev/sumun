// [PKG-4] 시스템 프록시 판정 — 새 동작(docs/ai/pkg-cases.md K17~K32, W3~W6, D7~D9)
// 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다(실행기의 실패 유형 판정).
// "없다" 단언마다 같은 테스트 안에 "있으면 잡힌다" 긍정 전제를 먼저 둔다(O30).
use sumun::core::sysproxy::{
    exit_warning, from_test_json, is_sumun_host, machine_hive, pac_target, parse_conn, parse_list, points_to, stale_port, targets, Conn, SysProxy,
};

fn on(server: &str) -> SysProxy {
    SysProxy { enable: true, server: server.to_string(), ..SysProxy::default() }
}

// 이진 값: [버전][카운터][flags][길이·프록시][길이·예외][길이·PAC]
fn blob(flags: u32, proxy: &str, bypass: &str, pac: &str) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&0x46u32.to_le_bytes());
    b.extend_from_slice(&7u32.to_le_bytes());
    b.extend_from_slice(&flags.to_le_bytes());
    for s in [proxy, bypass, pac] {
        b.extend_from_slice(&(s.len() as u32).to_le_bytes());
        b.extend_from_slice(s.as_bytes());
    }
    b.extend_from_slice(&[0u8; 32]);
    b
}

#[test]
fn k18_every_server_shape_pointing_at_sumun_port_counts() {
    for s in [
        "127.0.0.1:8080",
        "localhost:8080",
        "LOCALHOST:8080",
        "[::1]:8080",
        "http=127.0.0.1:8080;https=127.0.0.1:8080",
        "https=127.0.0.1:8080",
        "http://127.0.0.1:8080",
        "  127.0.0.1:8080  ",
        "127.1:8080",
        "2130706433:8080",
        "0x7f.1:8080",
        "socks=127.0.0.1:8080",
        "ftp=proxy.corp:21;http=localhost:8080",
    ] {
        assert_eq!(points_to(&on(s), 8080), true, "sumun 포트를 가리킴(K18): {s:?}");
    }
    // K19·W4: 다른 루프백 주소·다른 포트·바깥 프록시·꺼짐은 아님
    for s in ["127.0.0.2:8080", "127.0.0.1:8081", "proxy.corp:3128", "", "ftp=127.0.0.1:8080"] {
        assert_eq!(points_to(&on(s), 8080), false, "sumun 포트 아님(K19·W4): {s:?}");
    }
    let off = SysProxy { enable: false, server: "127.0.0.1:8080".into(), ..SysProxy::default() };
    assert_eq!(points_to(&off, 8080), false, "ProxyEnable 0이고 이진 값도 없으면 아님(W4)");
}

#[test]
fn list_parsing_hosts_and_default_port() {
    assert_eq!(parse_list("http=a.example:3128;https=[::1]:9000"), vec![("a.example".to_string(), 3128), ("::1".to_string(), 9000)], "항목·IPv6 괄호");
    assert_eq!(parse_list("127.0.0.1"), vec![("127.0.0.1".to_string(), 80)], "포트 없으면 80");
    assert_eq!(parse_list("127.0.0.1:0;x:99999;y:abc"), vec![], "포트 0·범위 밖·숫자 아님은 버림");
    assert_eq!(is_sumun_host("localhost."), true, "끝 점");
    assert_eq!(is_sumun_host("::ffff:127.0.0.1"), true, "IPv4 매핑");
    assert_eq!(is_sumun_host("0177.0.0.1"), true, "8진수");
    assert_eq!(is_sumun_host("127.0.0.2"), false, "127.0.0.2는 sumun이 듣지 않음(K19)");
    assert_eq!(is_sumun_host("sumun.example"), false, "바깥 이름");
}

#[test]
fn binary_connection_value_flags_decide_k21_k22_w5_w6() {
    let c = parse_conn(&blob(0x3, "127.0.0.1:8080", "<local>", ""));
    assert_eq!(c, Some(Conn { flags: 0x3, proxy: "127.0.0.1:8080".into(), pac: String::new() }), "이진 값 해석: flags·프록시 문자열");
    assert_eq!(parse_conn(&[1, 2, 3]), None, "짧은 값은 None");
    // K22: ProxyEnable 0이어도 이진 flags에 프록시(0x2)가 있으면 그 서버를 본다(D7)
    let k22 = SysProxy { enable: false, server: "127.0.0.1:8080".into(), conn: Some(Conn { flags: 0x3, proxy: "127.0.0.1:8080".into(), pac: String::new() }), ..SysProxy::default() };
    assert_eq!(points_to(&k22, 8080), true, "이진 flags 0x3 + 서버(K22)");
    // W6: ProxyEnable 0, 이진 flags 0x1(직접)이면 서버 흔적은 무시
    let w6 = SysProxy { enable: false, server: "127.0.0.1:8080".into(), conn: Some(Conn { flags: 0x1, proxy: "127.0.0.1:8080".into(), pac: String::new() }), ..SysProxy::default() };
    assert_eq!(points_to(&w6, 8080), false, "흔적만(W6)");
    // K21·W5: 자동 감지만(0x9)은 대상 없음
    let w5 = SysProxy { conn: Some(Conn { flags: 0x9, proxy: String::new(), pac: String::new() }), ..SysProxy::default() };
    assert_eq!(targets(&w5), vec![], "자동 감지만(W5)");
}

#[test]
fn k20_pac_address_on_sumun_port_counts() {
    assert_eq!(pac_target("http://127.0.0.1:8080/proxy.pac"), Some(("127.0.0.1".to_string(), 8080)), "PAC 주소 호스트·포트");
    assert_eq!(pac_target("https://localhost/p.pac"), Some(("localhost".to_string(), 443)), "https 기본 443");
    assert_eq!(pac_target("file:///C:/p.pac"), None, "http(s)만");
    let k20 = SysProxy { enable: false, pac: "http://127.0.0.1:8080/proxy.pac".into(), ..SysProxy::default() };
    assert_eq!(points_to(&k20, 8080), true, "ProxyEnable 0 + AutoConfigURL이 sumun 포트(K20)");
    let conn_pac = SysProxy { conn: Some(Conn { flags: 0x5, proxy: String::new(), pac: "http://localhost:8080/x.pac".into() }), ..SysProxy::default() };
    assert_eq!(points_to(&conn_pac, 8080), true, "이진 값 flags 0x4 PAC");
    let unused_pac = SysProxy { conn: Some(Conn { flags: 0x1, proxy: String::new(), pac: "http://localhost:8080/x.pac".into() }), ..SysProxy::default() };
    assert_eq!(points_to(&unused_pac, 8080), false, "flags에 PAC가 없으면 이진 값의 PAC 문자열은 무시");
}

#[test]
fn k26_winhttp_and_k24_machine_hive() {
    let wh = SysProxy { winhttp: Some(Conn { flags: 0x3, proxy: "127.0.0.1:8080".into(), pac: String::new() }), ..SysProxy::default() };
    assert_eq!(points_to(&wh, 8080), true, "WinHTTP 프록시가 sumun 포트(K26)");
    let direct = SysProxy { winhttp: Some(Conn { flags: 0x1, proxy: "127.0.0.1:8080".into(), pac: String::new() }), ..SysProxy::default() };
    assert_eq!(points_to(&direct, 8080), false, "WinHTTP 직접이면 아님");
    assert_eq!(machine_hive(Some(0)), true, "ProxySettingsPerUser=0 → HKLM(K24)");
    assert_eq!(machine_hive(Some(1)), false, "1 → HKCU");
    assert_eq!(machine_hive(None), false, "정책 없음 → HKCU");
}

#[test]
fn k28_stale_loopback_port_nobody_listens_on() {
    let sp = on("127.0.0.1:8080");
    assert_eq!(stale_port(&sp, Some(9000), &|_| false), Some(8080), "가리키는 포트를 아무도 듣지 않음 → 경고(K28·K29)");
    assert_eq!(stale_port(&sp, Some(9000), &|p| p == 8080), None, "남이 듣는 중(다른 sumun·다른 프록시 — W3)이면 아님");
    assert_eq!(stale_port(&sp, Some(8080), &|_| false), None, "이번 포트면 아님(지금 받고 있음)");
    assert_eq!(stale_port(&on("proxy.corp:8080"), Some(9000), &|_| false), None, "루프백이 아니면 아님(W4)");
}

#[test]
fn k17_exit_warning_only_for_this_process_port() {
    let sp = on("http=127.0.0.1:8080;https=127.0.0.1:8080");
    assert_eq!(exit_warning(&sp, Some(8080)), true, "이 프로세스 포트를 가리킨 채 종료 → 경고(K17)");
    assert_eq!(exit_warning(&sp, Some(8081)), false, "다른 sumun 포트(K32·W3)는 아님");
    assert_eq!(exit_warning(&sp, None), false, "포트를 못 잡은 실행은 아님");
}

#[test]
fn test_input_json_shape() {
    let sp = from_test_json(r#"{"ProxyEnable":1,"ProxyServer":"localhost:7000","AutoConfigURL":"","flags":3}"#);
    assert_eq!(sp.as_ref().is_some_and(|sp| points_to(sp, 7000)), true, "시험 입력 ProxyEnable·ProxyServer");
    let w5 = from_test_json(r#"{"ProxyEnable":0,"ProxyServer":"","AutoConfigURL":"","flags":9}"#);
    assert_eq!(w5.as_ref().map(targets), Some(vec![]), "자동 감지만");
    assert_eq!(from_test_json("not json"), None, "깨진 JSON은 None");
}
