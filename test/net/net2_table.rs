// [NET-2] ETW 이벤트 조각 → 연결 줄(사례 docs/ai/net-cases.md N24·N25②·N26·N27·N28·N29·N30, 결정 D10·D12·D13)
// 칸 꼴은 net0·net1 실측 그대로: IPv4 = 첫 바이트가 낮은 자리 숫자, IPv6 = 32자리 16진, 포트 = 바이트 뒤집힘.
// Kernel-Network는 내용의 PID, DNS-Client는 머리 PID(NET-1 E729·E730). 시험 주소는 문서용(192.0.2.x·198.51.100.x·203.0.113.x·2001:db8::)만(N40).
// "없다" 단언 앞에 같은 테스트의 긍정 전제를 둔다(O30).
use std::collections::BTreeMap;
use sumun::core::netconn::{ConnRow, Limits, Proto, RawEvent, Table};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const DNS: &str = "Microsoft-Windows-DNS-Client";
const KP: &str = "Microsoft-Windows-Kernel-Process";

fn ip4(s: &str) -> String {
    let b: Vec<u64> = s.split('.').map(|x| x.parse().unwrap()).collect();
    (b[0] + (b[1] << 8) + (b[2] << 16) + (b[3] << 24)).to_string()
}
fn be16(p: u16) -> String {
    p.swap_bytes().to_string()
}
fn ev(provider: &str, id: u32, header_pid: u32, pairs: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.to_string(), id, header_pid, data }
}
fn start(pid: u32, image: &str) -> RawEvent {
    ev(KP, 1, 4, &[("ProcessID", pid.to_string()), ("ImageName", format!("\\Device\\HarddiskVolume9\\Test\\{image}"))])
}
fn stop(pid: u32) -> RawEvent {
    ev(KP, 2, 4, &[("ProcessID", pid.to_string())])
}
fn dns(header_pid: u32, name: &str, results: &str) -> RawEvent {
    ev(DNS, 3008, header_pid, &[("QueryName", name.to_string()), ("QueryResults", results.to_string())])
}
// IPv4 TCP·UDP: id 12 연결, 10 보냄, 11 받음, 42 UDP 보냄, 43 UDP 받음. 머리 PID는 실측처럼 4
fn net4(id: u32, pid: u32, addr: &str, port: u16, size: u64) -> RawEvent {
    ev(KN, id, 4, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", ip4(addr)), ("saddr", ip4("192.0.2.200")),
        ("dport", be16(port)), ("sport", be16(50000))])
}
// IPv6: 28 연결, 26 보냄, 27 받음, 58 UDP 보냄, 59 UDP 받음
fn net6(id: u32, pid: u32, hex: &str, port: u16, size: u64) -> RawEvent {
    ev(KN, id, 4, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", hex.to_string()),
        ("saddr", "20010DB80000000000000000000000C8".to_string()), ("dport", be16(port)), ("sport", be16(50000))])
}
fn tcp(pid: u32, addr: &str, port: u16, sent: u64, recv: u64) -> Vec<RawEvent> {
    vec![net4(12, pid, addr, port, 0), net4(10, pid, addr, port, sent), net4(11, pid, addr, port, recv)]
}
fn table() -> Table {
    Table::new(Limits::default())
}
fn feed(t: &mut Table, evs: impl IntoIterator<Item = RawEvent>) {
    for e in evs {
        t.push(&e);
    }
}
fn find<'a>(rows: &'a [ConnRow], prog: &str, port: u16) -> Option<&'a ConnRow> {
    rows.iter().find(|r| r.prog == prog && r.port == port)
}
// 2001:db8::<n> 의 32자리 16진
fn v6hex(n: u32) -> String {
    format!("20010DB8{:024X}", n)
}

#[test]
fn curl_events_become_one_named_row() {
    let mut t = table();
    feed(&mut t, [start(5000, "curl.exe"), dns(5000, "example.com", "192.0.2.10;")]);
    feed(&mut t, tcp(5000, "192.0.2.10", 80, 86, 935));
    let rows = t.conns();
    let r = find(&rows, "curl.exe", 80);
    assert_eq!(r.is_some(), true, "curl.exe 줄: {rows:?}");
    let r = r.unwrap();
    assert_eq!((r.pid, r.proto, r.sent, r.recv), (5000, Proto::Tcp, 86, 935), "PID·TCP·보냄·받음");
    assert_eq!(r.name.as_deref(), Some("example.com"), "같은 PID가 찾은 이름");
    assert_eq!(r.peer(), "example.com:80", "상대 표시");
    assert_eq!(r.path, "\\Device\\HarddiskVolume9\\Test\\curl.exe", "전체 경로도 남김(D3)");
    assert_eq!(rows.len(), 1, "연결·보냄·받음 이벤트는 한 줄: {rows:?}");
}

#[test]
fn name_comes_only_from_the_same_pid_dns() {
    // N24: 6000이 같은 주소를 evil.example로 답받아도 7000의 연결에는 안 붙는다. 7000이 스스로 찾으면 붙는다(긍정 전제)
    let mut t = table();
    feed(&mut t, [start(6000, "evil.exe"), dns(6000, "evil.example", "203.0.113.5;"), start(7000, "other.exe"), start(7100, "good.exe")]);
    feed(&mut t, tcp(7000, "203.0.113.5", 443, 1, 1));
    feed(&mut t, [dns(7100, "good.example", "203.0.113.5;")]);
    feed(&mut t, tcp(7100, "203.0.113.5", 443, 1, 1));
    let rows = t.conns();
    let good = find(&rows, "good.exe", 443);
    assert_eq!(good.map(|r| r.peer()), Some("good.example:443".to_string()), "자기 DNS 이름(긍정 전제): {rows:?}");
    let other = find(&rows, "other.exe", 443);
    assert_eq!(other.map(|r| (r.name.clone(), r.peer())), Some((None, "203.0.113.5:443".to_string())), "남이 찾은 이름 안 붙음(N24): {rows:?}");
}

#[test]
fn dns_uses_header_pid_and_network_uses_content_pid() {
    // N25②: DNS 내용에 다른 PID 칸이 있어도 머리 PID(쓴 프로그램)에만. Kernel-Network는 머리 4·내용 PID
    let mut t = table();
    let mut d = dns(100, "fake.example", "198.51.100.7;");
    d.data.insert("PID".to_string(), "200".to_string());
    feed(&mut t, [start(100, "writer.exe"), start(200, "victim.exe"), d]);
    feed(&mut t, tcp(100, "198.51.100.7", 80, 1, 1));
    feed(&mut t, tcp(200, "198.51.100.7", 80, 1, 1));
    let rows = t.conns();
    let w = find(&rows, "writer.exe", 80);
    assert_eq!(w.map(|r| (r.pid, r.name.clone())), Some((100, Some("fake.example".to_string()))), "머리 PID 쪽엔 붙음(긍정 전제): {rows:?}");
    let v = find(&rows, "victim.exe", 80);
    assert_eq!(v.map(|r| (r.pid, r.name.clone())), Some((200, None)), "내용 PID 칸은 안 믿음: {rows:?}");
}

#[test]
fn malformed_events_are_dropped_and_counted() {
    // N26: 형이 틀린 이벤트는 버리고 센다. 패닉 없음
    let mut t = table();
    feed(&mut t, tcp(5000, "192.0.2.10", 80, 1, 1));
    assert_eq!(t.conns().len(), 1, "정상 이벤트는 줄(긍정 전제)");
    let base = net4(10, 5001, "192.0.2.11", 80, 5);
    let with = |k: &str, v: &str| {
        let mut e = base.clone();
        e.data.insert(k.to_string(), v.to_string());
        e
    };
    let without = |k: &str| {
        let mut e = base.clone();
        e.data.remove(k);
        e
    };
    let bad = vec![
        with("size", "abc"), with("size", "-1"), with("size", ""), without("size"),
        with("daddr", "abc"), with("daddr", "-5"), with("daddr", "20010DB8"), with("daddr", "ZZ010DB8000000000000000000000001"),
        with("dport", "70000"), with("dport", "x"), without("dport"),
        with("PID", "x"), with("PID", "-1"), without("PID"), without("daddr"),
    ];
    let n = bad.len() as u64;
    feed(&mut t, bad);
    assert_eq!(t.dropped(), n, "버린 수 = 넣은 나쁜 이벤트 수");
    assert_eq!(t.conns().len(), 1, "나쁜 이벤트는 줄을 만들지 않음");
    // 모르는 Id·모르는 공급자는 줄 없음(버린 수에도 안 셈 — 정상 기록에도 쓰지 않는 Id가 많다)
    feed(&mut t, [ev(KN, 9999, 4, &[("PID", "1".into())]), ev("Other-Provider", 10, 4, &[])]);
    assert_eq!((t.conns().len(), t.dropped()), (1, n), "모르는 Id·공급자 무시");
}

#[test]
fn sizes_saturate_and_system_pids_are_system() {
    let mut t = table();
    let max = u64::MAX.to_string();
    feed(&mut t, [start(5000, "big.exe")]);
    for _ in 0..2 {
        let mut e = net4(10, 5000, "192.0.2.12", 80, 0);
        e.data.insert("size".to_string(), max.clone());
        t.push(&e);
    }
    let rows = t.conns();
    assert_eq!(find(&rows, "big.exe", 80).map(|r| r.sent), Some(u64::MAX), "합은 최댓값에서 멈춤(넘침 없음): {rows:?}");
    feed(&mut t, tcp(4, "192.0.2.13", 443, 1, 1));
    feed(&mut t, tcp(0, "192.0.2.14", 443, 1, 1));
    feed(&mut t, tcp(777, "192.0.2.15", 443, 1, 1));
    let rows = t.conns();
    let progs: Vec<(u32, String)> = rows.iter().map(|r| (r.pid, r.prog.clone())).collect();
    assert_eq!(progs.contains(&(4, "System".to_string())) && progs.contains(&(0, "System".to_string())), true, "PID 4·0은 System: {progs:?}");
    assert_eq!(progs.contains(&(777, "(pid 777)".to_string())), true, "시작 기록 없는 PID는 (pid N): {progs:?}");
}

#[test]
fn dns_answers_are_bounded_and_normalized() {
    // N27
    let mut t = table();
    feed(&mut t, [start(10, "a.exe")]);
    // 빈 답·;;;; — 패닉 없음
    feed(&mut t, [dns(10, "empty.example", ""), dns(10, "semi.example", ";;;;")]);
    // CNAME 섞임 + ::ffff: 꼴
    feed(&mut t, [dns(10, "Alias.Example.COM.", "type: 5 real.example;::ffff:192.0.2.9;")]);
    feed(&mut t, tcp(10, "192.0.2.9", 80, 1, 1));
    // 주소 1만 개: 앞 64개만
    let many: String = (0..10_000u32).map(|i| format!("2001:db8::{:x};", i + 1)).collect();
    feed(&mut t, [dns(10, "many.example", &many)]);
    for i in [1u32, 64, 65, 10_000] {
        feed(&mut t, [net6(28, 10, &v6hex(i), 443, 0), net6(26, 10, &v6hex(i), 443, 1)]);
    }
    // 300자 이름, NUL 든 이름
    let long = format!("{}.example", "a".repeat(300));
    feed(&mut t, [dns(10, &long, "192.0.2.60;"), dns(10, "a\u{0}b.example", "192.0.2.61;")]);
    feed(&mut t, tcp(10, "192.0.2.60", 80, 1, 1));
    feed(&mut t, tcp(10, "192.0.2.61", 80, 1, 1));
    let rows = t.conns();
    let by_addr = |a: &str| rows.iter().find(|r| r.addr.to_string() == a).map(|r| r.name.clone());
    assert_eq!(by_addr("192.0.2.9"), Some(Some("alias.example.com".to_string())), "소문자·끝 점 없음, ::ffff:은 IPv4로: {rows:?}");
    assert_eq!(by_addr("2001:db8::1"), Some(Some("many.example".to_string())), "첫 주소는 이름");
    assert_eq!(by_addr("2001:db8::40"), Some(Some("many.example".to_string())), "64번째까지 이름");
    assert_eq!(by_addr("2001:db8::41"), Some(None), "65번째부터 버림");
    assert_eq!(by_addr("2001:db8::2710"), Some(None), "1만 번째 버림");
    let ln = by_addr("192.0.2.60").flatten().unwrap_or_default();
    assert_eq!((ln.chars().count() <= 254, ln.ends_with('…')), (true, true), "긴 이름은 잘림 표시: {} 글자", ln.chars().count());
    assert_eq!(by_addr("192.0.2.61"), Some(Some("a\u{0}b.example".to_string())), "NUL은 그대로 담음(화면이 숨은 문자로 표시)");
}

#[test]
fn flood_is_capped_merged_and_counted() {
    // N28: 서로 다른 상대 20만 개 → 줄 상한, 지운 수. 같은 연결은 한 줄로. 놓친 수는 따로
    let mut t = Table::new(Limits { max_conns: 1_000, ..Limits::default() });
    feed(&mut t, [start(9000, "flood.exe"), start(9100, "same.exe")]);
    for _ in 0..1_000 {
        t.push(&net4(10, 9100, "192.0.2.70", 80, 2));
    }
    let rows = t.conns();
    assert_eq!(find(&rows, "same.exe", 80).map(|r| r.sent), Some(2_000), "같은 연결 1,000 이벤트 → 한 줄 합: {}", rows.len());
    assert_eq!(rows.len(), 1, "한 줄");
    for i in 0..200_000u32 {
        let port = (i % 65_535 + 1) as u16;
        t.push(&net6(58, 9000, &v6hex(i / 65_535 + 1), port, 1));
    }
    let rows = t.conns();
    assert_eq!(rows.len(), 1_000, "줄 상한");
    assert_eq!(t.evicted(), 200_001 - 1_000, "지운 줄 수(same.exe 1 + 흐름 20만 − 남은 1,000)");
    assert_eq!(rows.iter().all(|r| r.proto == Proto::Udp || r.prog == "same.exe"), true, "UDP 줄");
    assert_eq!(t.lost(), 0, "놓친 수 기본 0");
    t.add_lost(5);
    t.add_lost(u64::MAX);
    assert_eq!(t.lost(), u64::MAX, "놓친 수는 더하고 포화");
}

#[test]
fn program_totals_survive_eviction() {
    // N29·D13: 폭주가 Y의 줄을 밀어내도 Y의 합계는 남고, X는 합계로 보인다. 프로그램 수에도 상한
    let mut t = Table::new(Limits { max_conns: 100, max_progs: 50, ..Limits::default() });
    feed(&mut t, [start(9200, "y.exe"), start(9300, "x.exe")]);
    feed(&mut t, tcp(9200, "192.0.2.80", 443, 7, 8));
    for i in 0..5_000u32 {
        t.push(&net6(58, 9300, &v6hex(i + 1), 53, 3));
    }
    let rows = t.conns();
    assert_eq!(find(&rows, "y.exe", 443).is_some(), false, "Y 줄은 밀려남(전제)");
    let progs = t.programs();
    let y = progs.iter().find(|p| p.prog == "y.exe");
    assert_eq!(y.map(|p| (p.sent, p.recv, p.conns)), Some((7, 8, 1)), "Y 합계는 남음: {progs:?}");
    let x = progs.iter().find(|p| p.prog == "x.exe");
    assert_eq!(x.map(|p| (p.sent, p.conns)), Some((15_000, 5_000)), "X 합계: {progs:?}");
    // 프로그램 100개 → 상한 50, 가장 최근 것은 남음
    for p in 0..100u32 {
        feed(&mut t, [start(20_000 + p, &format!("p{p}.exe"))]);
        feed(&mut t, tcp(20_000 + p, "192.0.2.90", 80, 1, 1));
    }
    let progs = t.programs();
    assert_eq!(progs.len() <= 50, true, "프로그램 상한: {}", progs.len());
    assert_eq!(progs.iter().any(|p| p.prog == "p99.exe"), true, "가장 최근 프로그램은 남음");
}

#[test]
fn reused_pid_does_not_rename_old_rows() {
    // N30: 끝난 프로세스의 PID를 새 프로그램이 받아도 옛 줄의 이름·DNS는 그대로, 새 줄에 옛 DNS 이름이 안 붙음
    let mut t = table();
    feed(&mut t, [start(300, "a.exe"), dns(300, "old.example", "192.0.2.50;")]);
    feed(&mut t, tcp(300, "192.0.2.50", 80, 1, 1));
    feed(&mut t, [stop(300), start(300, "b.exe")]);
    feed(&mut t, tcp(300, "192.0.2.50", 81, 1, 1));
    let rows = t.conns();
    assert_eq!(find(&rows, "a.exe", 80).map(|r| r.name.clone()), Some(Some("old.example".to_string())), "옛 줄은 a.exe·old.example: {rows:?}");
    assert_eq!(find(&rows, "b.exe", 81).map(|r| r.name.clone()), Some(None), "새 줄은 b.exe·이름 없음: {rows:?}");
    assert_eq!(rows.iter().any(|r| r.port == 80 && r.prog == "b.exe"), false, "옛 줄이 b.exe로 안 바뀜");
}

#[test]
fn loopback_peers_are_hidden() {
    // D10: 127/8·::1·::ffff:127.x는 줄 없음. 바깥 주소는 줄(긍정 전제)
    let mut t = table();
    feed(&mut t, [start(5000, "curl.exe")]);
    feed(&mut t, tcp(5000, "127.0.0.1", 8080, 1, 1));
    feed(&mut t, tcp(5000, "127.9.9.9", 8081, 1, 1));
    feed(&mut t, [net6(26, 5000, "00000000000000000000000000000001", 8082, 1), net6(26, 5000, "00000000000000000000FFFF7F000001", 8083, 1)]);
    feed(&mut t, tcp(5000, "192.0.2.10", 80, 1, 1));
    let rows = t.conns();
    assert_eq!(rows.iter().map(|r| r.port).collect::<Vec<_>>(), vec![80], "바깥 연결만: {rows:?}");
}

#[test]
fn ipv6_udp_and_copy_events() {
    let mut t = table();
    feed(&mut t, [start(5000, "curl.exe"), dns(5000, "v6.example", "2001:db8::1;")]);
    let a = "20010DB8000000000000000000000001";
    // 28 연결, 26 보냄 86, 27 받음 5, 34(복사)는 같은 바이트 930을 또 냄 → 크기에 안 더함
    feed(&mut t, [net6(28, 5000, a, 80, 0), net6(26, 5000, a, 80, 86), net6(27, 5000, a, 80, 5), net6(34, 5000, a, 80, 930)]);
    // IPv4 18(복사)도 안 더함
    feed(&mut t, tcp(5000, "192.0.2.10", 80, 1, 2));
    t.push(&net4(18, 5000, "192.0.2.10", 80, 999));
    // UDP IPv4 보냄 42·받음 43
    feed(&mut t, [net4(42, 5000, "192.0.2.53", 53, 40), net4(43, 5000, "192.0.2.53", 53, 120)]);
    let rows = t.conns();
    let v6 = rows.iter().find(|r| r.addr.to_string() == "2001:db8::1");
    assert_eq!(v6.map(|r| (r.peer(), r.sent, r.recv)), Some(("v6.example:80".to_string(), 86, 5)), "IPv6 줄·복사 34 안 더함: {rows:?}");
    let v4 = rows.iter().find(|r| r.addr.to_string() == "192.0.2.10");
    assert_eq!(v4.map(|r| (r.sent, r.recv)), Some((1, 2)), "복사 18 안 더함");
    let udp = rows.iter().find(|r| r.port == 53);
    assert_eq!(udp.map(|r| (r.proto, r.sent, r.recv, r.peer())), Some((Proto::Udp, 40, 120, "192.0.2.53:53".to_string())), "UDP 줄");
    let bare = Table::new(Limits::default());
    drop(bare);
    let mut t2 = table();
    feed(&mut t2, [net6(26, 1, "20010DB8000000000000000000000002", 443, 1)]);
    assert_eq!(t2.conns().first().map(|r| r.peer()), Some("[2001:db8::2]:443".to_string()), "이름 없는 IPv6는 [주소]:포트");
}

#[test]
fn json_lines_are_parsed_strictly() {
    let ok = r#"{"provider":"Microsoft-Windows-Kernel-Network","id":10,"header_pid":4,"data":{"PID":"5000","size":"86"}}"#;
    let e = RawEvent::from_json_line(ok);
    assert_eq!(e.as_ref().map(|e| (e.provider.as_str(), e.id, e.header_pid, e.data.get("size").map(String::as_str))),
        Some((KN, 10, 4, Some("86"))), "정상 줄(긍정 전제)");
    for bad in [
        "not json",
        "{}",
        r#"{"provider":"x","id":10,"header_pid":4,"data":{"PID":5000}}"#,
        r#"{"provider":"x","id":-1,"header_pid":4,"data":{}}"#,
        r#"{"provider":"x","id":10,"header_pid":"4","data":{}}"#,
        r#"{"provider":"x","id":10,"header_pid":4,"data":{},"extra":1}"#,
        r#"{"provider":"x","id":10,"header_pid":4,"data":{"Q":"\ud800"}}"#,
        r#"[1,2,3]"#,
    ] {
        assert_eq!(RawEvent::from_json_line(bad), None, "거부: {bad}");
    }
}
