// [CORE-4] 목적지 판정 — 새 동작 (core4-cases.md B3·B4·B5·B6·B7·B8·B9·B21, 결정 L2·L3·L4·L7·L9·L12·L13)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io;
use std::net::{IpAddr, SocketAddr, TcpListener};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use sumun::core::dest::{connect_staggered, decide, is_internal, parse_host, Decision, Host, Net};

fn ip(s: &str) -> IpAddr {
    s.parse().unwrap()
}

fn sa(s: &str) -> SocketAddr {
    s.parse().unwrap()
}

// 이름마다 정한 주소를 돌려주는 해석기와 부른 횟수
fn net_with(table: Vec<(&'static str, Vec<&'static str>)>, own: Vec<&'static str>) -> (Net, Arc<AtomicUsize>) {
    let calls = Arc::new(AtomicUsize::new(0));
    let c2 = calls.clone();
    let resolve = Arc::new(move |name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        c2.fetch_add(1, Ordering::SeqCst);
        match table.iter().find(|(n, _)| *n == name) {
            Some((_, v)) => Ok(v.iter().map(|a| SocketAddr::new(a.parse().unwrap(), port)).collect()),
            None => Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름")),
        }
    });
    let own: Vec<IpAddr> = own.iter().map(|a| a.parse().unwrap()).collect();
    (Net { resolve, own_ips: Arc::new(move || own.clone()) }, calls)
}

fn soon() -> Instant {
    Instant::now() + Duration::from_secs(3)
}

#[test]
fn b3_l3_internal_v4_ranges_and_edges() {
    let internal = [
        "127.0.0.1", "127.0.0.2", "127.255.255.254", "0.0.0.0", "0.1.2.3", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.0.1",
        "169.254.169.254", "100.64.0.1", "100.127.255.255", "224.0.0.1", "240.0.0.1", "255.255.255.255",
    ];
    for a in internal {
        assert_eq!(is_internal(ip(a)), true, "내부여야 함: {a}");
    }
    let public = ["172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "11.0.0.1", "8.8.8.8", "203.0.113.5"];
    for a in public {
        assert_eq!(is_internal(ip(a)), false, "공개여야 함: {a}");
    }
}

#[test]
fn b3_l3_internal_v6_ranges_embedded_v4() {
    let internal = [
        "::1", "::", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:0:127.0.0.1", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b:1::a00:1", "fe80::1",
        "fc00::1", "fd7a:115c:a1e0::1", "fec0::1", "ff02::1",
    ];
    for a in internal {
        assert_eq!(is_internal(ip(a)), true, "내부여야 함: {a}");
    }
    // NAT64 망의 공개 사이트, 6to4·Teredo(겉모양 — 공개), 일반 공개 v6
    let public = ["64:ff9b::808:808", "::ffff:8.8.8.8", "2002:7f00:1::1", "2001:0:4136:e378::1", "2606:4700::1"];
    for a in public {
        assert_eq!(is_internal(ip(a)), false, "공개여야 함: {a}");
    }
}

#[test]
fn b6_b7_l7_exception_names_are_localhost_and_dot_localhost_only() {
    for h in ["localhost", "LOCALHOST", "localhost.", "app.localhost", "a.b.localhost", "App.LocalHost", "A.B.LOCALHOST.", "app.localhost."] {
        assert_eq!(parse_host(h), Some(Host::Local), "예외 이름이어야 함: {h}");
    }
    // 글자에 localhost가 들어 있어도 예외가 아니다
    for h in ["localhost.lvh.me", "x.localhost.lvh.me", "evil-localhost.lvh.me", "localhostx", "xlocalhost", "localhost.localdomain", "localhost.attacker.test"] {
        assert_eq!(matches!(parse_host(h), Some(Host::Name(_))), true, "보통 이름이어야 함: {h} → {:?}", parse_host(h));
    }
    // 빈 라벨은 모양 오류
    for h in ["localhost..", ".localhost", "a..localhost", "..", "."] {
        assert_eq!(parse_host(h), None, "모양 오류여야 함: {h}");
    }
}

#[test]
fn b7_names_are_lowercased_without_trailing_dot() {
    assert_eq!(parse_host("LVH.ME."), Some(Host::Name("lvh.me".into())));
    assert_eq!(parse_host("LocalHost.Lvh.Me"), Some(Host::Name("localhost.lvh.me".into())));
    assert_eq!(parse_host("a_b-c.test"), Some(Host::Name("a_b-c.test".into())));
    assert_eq!(parse_host("DEVBOX"), Some(Host::Name("devbox".into())), "점 없는 이름(컴퓨터 이름)은 받는다");
}

#[test]
fn b8_ip_literals() {
    assert_eq!(parse_host("127.0.0.1"), Some(Host::Ip(ip("127.0.0.1"))));
    assert_eq!(parse_host("192.168.0.1"), Some(Host::Ip(ip("192.168.0.1"))), "사설 IP 글자는 사용자가 친 주소(G3)");
    assert_eq!(parse_host("[::1]"), Some(Host::Ip(ip("::1"))));
    assert_eq!(parse_host("[fe80::1]"), Some(Host::Ip(ip("fe80::1"))));
    assert_eq!(parse_host("[::ffff:127.0.0.1]"), Some(Host::Ip(ip("::ffff:127.0.0.1"))));
}

#[test]
fn l9_l12_l13_bad_shapes_are_none() {
    let bad = [
        // L9 숫자처럼 생긴 이름
        "0x7f000001", "2130706433", "0", "127.1", "0x7f.1", "0177.0.0.1", "127.0.0.01", "127.0.0.1.", "1.2.3.0x4", "a.0x10",
        // L12 쓸모없는 IP 글자
        "0.0.0.0", "0.1.2.3", "224.0.0.1", "255.255.255.255", "[::]", "[ff02::1]", "[::ffff:0.0.0.0]", "[::ffff:224.0.0.1]",
        // L13 글자 모양
        "", "::1", "[::1%1]", "[fe80::1%2516]", "lv%68.me", "a b", "lvh.me\\", "例え.jp", "ｌｖｈ.me", "a:b", "[::1", "::1]", "user@lvh.me", "*.test",
    ];
    // 긍정 전제: 보통 이름과 IP는 받는다
    assert_eq!(parse_host("example.com").is_some(), true, "전제: example.com");
    assert_eq!(parse_host("1.2.3.4").is_some(), true, "전제: 1.2.3.4");
    for h in bad {
        assert_eq!(parse_host(h), None, "모양 오류여야 함: {h:?}");
    }
}

#[test]
fn decide_ip_literals_and_localhost_skip_resolver() {
    let (net, calls) = net_with(vec![("app.localhost", vec!["203.0.113.5"]), ("localhost", vec!["203.0.113.5"])], vec![]);
    assert_eq!(decide(&Host::Ip(ip("127.0.0.1")), 80, &net, soon()), Decision::Connect(vec![sa("127.0.0.1:80")]), "IP 글자 루프백은 허용(G3)");
    assert_eq!(decide(&Host::Ip(ip("10.0.0.1")), 80, &net, soon()), Decision::Connect(vec![sa("10.0.0.1:80")]));
    assert_eq!(decide(&Host::Local, 3000, &net, soon()), Decision::Connect(vec![sa("[::1]:3000"), sa("127.0.0.1:3000")]), "::1 먼저(L8)");
    assert_eq!(calls.load(Ordering::SeqCst), 0, "해석기 호출 0(B9)");
}

#[test]
fn b1_b4_b21_names_resolving_internal_are_rebind() {
    let (net, calls) = net_with(
        vec![
            ("rebind.test", vec!["127.0.0.1"]),
            ("mixed1.test", vec!["203.0.113.5", "127.0.0.1"]),
            ("mixed2.test", vec!["127.0.0.1", "203.0.113.5"]),
            ("mapped.test", vec!["203.0.113.5", "::ffff:127.0.0.1"]),
            ("lan.test", vec!["192.168.35.1"]),
            ("mine.test", vec!["203.0.113.9"]),
            ("public.test", vec!["203.0.113.5", "2606:4700::1"]),
        ],
        vec!["203.0.113.9"],
    );
    let name = |s: &str| Host::Name(s.into());
    assert_eq!(decide(&name("rebind.test"), 80, &net, soon()), Decision::Rebind(ip("127.0.0.1")));
    assert_eq!(decide(&name("mixed1.test"), 80, &net, soon()), Decision::Rebind(ip("127.0.0.1")), "L2 섞이면 전체 거절");
    assert_eq!(decide(&name("mixed2.test"), 80, &net, soon()), Decision::Rebind(ip("127.0.0.1")));
    assert_eq!(decide(&name("mapped.test"), 80, &net, soon()), Decision::Rebind(ip("::ffff:127.0.0.1")));
    assert_eq!(decide(&name("lan.test"), 80, &net, soon()), Decision::Rebind(ip("192.168.35.1")));
    assert_eq!(decide(&name("mine.test"), 80, &net, soon()), Decision::Rebind(ip("203.0.113.9")), "L4 이 PC 자신의 주소");
    // 긍정 전제: 모두 공개면 그 목록 그대로
    assert_eq!(decide(&name("public.test"), 80, &net, soon()), Decision::Connect(vec![sa("203.0.113.5:80"), sa("[2606:4700::1]:80")]));
    assert_eq!(decide(&name("nothing.test"), 80, &net, soon()), Decision::Unreachable, "풀리지 않으면 unreachable");
    assert_eq!(calls.load(Ordering::SeqCst), 8, "이름마다 해석기 한 번(B5)");
}

#[test]
fn l10_resolve_past_deadline_is_unreachable() {
    let resolve = Arc::new(|_: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        std::thread::sleep(Duration::from_secs(5));
        Ok(vec![SocketAddr::new("203.0.113.5".parse().unwrap(), port)])
    });
    let net = Net { resolve, own_ips: Arc::new(Vec::new) };
    // 긍정 전제: 마감이 넉넉하면 해석기 결과로 연결 목록
    let resolve2 = Arc::new(|_: &str, port: u16| -> io::Result<Vec<SocketAddr>> { Ok(vec![SocketAddr::new("203.0.113.5".parse().unwrap(), port)]) });
    let net2 = Net { resolve: resolve2, own_ips: Arc::new(Vec::new) };
    assert_eq!(decide(&Host::Name("fast.test".into()), 80, &net2, soon()), Decision::Connect(vec![sa("203.0.113.5:80")]));
    let t = Instant::now();
    let d = decide(&Host::Name("slow.test".into()), 80, &net, Instant::now() + Duration::from_millis(500));
    let took = t.elapsed();
    assert_eq!(d, Decision::Unreachable);
    assert_eq!(took < Duration::from_millis(1500), true, "마감(0.5초) 뒤 곧 돌아옴: {took:?}");
}

#[test]
fn l8_connect_staggered_returns_connected_addr() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let p = l.local_addr().unwrap().port();
    let t = Instant::now();
    // ::1에는 아무도 없다 — Windows는 거절에 약 2초. 0.25초 뒤 127.0.0.1이 함께 시도돼 먼저 붙는다
    let got = connect_staggered(&[SocketAddr::new(ip("::1"), p), SocketAddr::new(ip("127.0.0.1"), p)], Instant::now() + Duration::from_secs(5));
    let took = t.elapsed();
    assert_eq!(got.as_ref().map(|(_, at)| *at), Some(SocketAddr::new(ip("127.0.0.1"), p)), "붙은 주소");
    assert_eq!(took < Duration::from_millis(1200), true, "2초 거절을 기다리지 않음: {took:?}");
    drop(l);
}
