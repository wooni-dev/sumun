// [NET-16] 수집기가 TCP 끊김(Kernel-Network 13·29)을 보냄 — 그 주인에게 이미 보낸 TCP 연결의 끊김만(docs/ai/net16-cases.md C1~C3·C6·C7·C10~C12, D-K1 (다)·D-K2 (다))
// - 열쇠 = PID·그 PID를 배운 차례·주소(앱과 같은 해석, ::ffff: 풀기)·dport·sport. 보낸 뒤 열쇠를 지움, 상한 MAX_CONN_KEYS(오래된 것부터)
// - 보내지 못한 13·29는 "계정 모름"에 세지 않음. "없다" 단언 앞에 긍정 전제(O30).
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;
use sumun::core::netconn::RawEvent;
use sumun::core::route::{keep_fields, Owner, Owners, MAX_CONN_KEYS};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const A: &str = "S-1-5-21-1000000001-1000000002-1000000003-1001";
const B: &str = "S-1-5-21-1000000001-1000000002-1000000003-1002";

fn ev(provider: &str, id: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid: 4, data }
}
/// IPv4 주소 → 수집기 칸 꼴(십진, 첫 바이트가 낮은 자리)
fn a4(a: [u8; 4]) -> String {
    u32::from_le_bytes(a).to_string()
}
/// IPv6 16바이트 → 32자 16진
fn a6(b: [u8; 16]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn be(p: u16) -> String {
    p.swap_bytes().to_string()
}
/// Kernel-Network 이벤트(id, PID, daddr 칸 글자, dport, sport)
fn kn(id: u32, pid: u32, daddr: &str, dport: u16, sport: u16) -> RawEvent {
    ev(KN, id, &[("PID", pid.to_string()), ("size", "0".into()), ("daddr", daddr.into()), ("saddr", a4([192, 0, 2, 200])), ("dport", be(dport)), ("sport", be(sport))])
}
fn end(pid: u32) -> RawEvent {
    ev(KP, 2, &[("ProcessID", pid.to_string()), ("ImageName", String::new())])
}
fn acct(s: &str) -> Option<Owner> {
    Some(Owner::Account(s.to_string()))
}

// k1 C1: PID 재사용 — B 연결의 늦은 13이 그 PID를 새로 받은 A(또는 시스템)에게 가지 않음
#[test]
fn k1_c1_reused_pid_does_not_get_old_close() {
    let mark = a4([192, 0, 2, 66]);
    let mut o = Owners::new();
    o.learn(700, B, 0);
    assert_eq!(o.route(&kn(12, 700, &mark, 443, 50001), 10), acct(B), "긍정 전제: B 연결 열기는 B");
    assert_eq!(o.route(&end(700), 20), acct(B), "긍정 전제: B 끝");
    o.learn(700, A, 30);
    assert_eq!(o.route(&kn(13, 700, &mark, 443, 50001), 40), None, "B 연결의 늦은 13 → 새 주인 A에게 안 감");
    let other = a4([198, 51, 100, 7]);
    assert_eq!(o.route(&kn(12, 700, &other, 443, 50002), 50), acct(A), "긍정 전제: A 연결 열기");
    assert_eq!(o.route(&kn(13, 700, &other, 443, 50002), 60), acct(A), "긍정 전제: A가 연 연결의 13은 A");
    // ⓑ 새 주인이 시스템 서비스(모든 계정에 감)
    let mut o = Owners::new();
    o.learn(701, B, 0);
    assert_eq!(o.route(&kn(12, 701, &mark, 443, 50003), 10), acct(B), "긍정 전제: B 연결");
    o.route(&end(701), 20);
    o.learn(701, "S-1-5-19", 30);
    assert_eq!(o.route(&kn(13, 701, &mark, 443, 50003), 40), None, "새 주인이 시스템이어도 안 감");
}

// k2 C2: 13의 PID가 0·4로 찍혀도 사람 계정 연결이 System(모든 계정)으로 가지 않음
#[test]
fn k2_c2_kernel_pid_close_of_person_conn_is_not_sent() {
    let mark = a4([192, 0, 2, 66]);
    let mut o = Owners::new();
    o.learn(700, B, 0);
    assert_eq!(o.route(&kn(12, 700, &mark, 443, 50001), 10), acct(B), "긍정 전제: B 연결");
    assert_eq!(o.route(&kn(13, 4, &mark, 443, 50001), 20), None, "PID 4로 찍힌 13 → 안 감");
    assert_eq!(o.route(&kn(13, 0, &mark, 443, 50001), 21), None, "PID 0으로 찍힌 13 → 안 감");
    let k = a4([203, 0, 113, 9]);
    assert_eq!(o.route(&kn(12, 4, &k, 445, 50100), 30), Some(Owner::System), "긍정 전제: 진짜 커널 연결");
    assert_eq!(o.route(&kn(13, 4, &k, 445, 50100), 40), Some(Owner::System), "긍정 전제: 진짜 커널 연결의 13은 System");
}

// k3 C3: 13·29는 정확히 6칸, 목록 밖 Id는 그대로 막힘
#[test]
fn k3_c3_close_fields_are_the_six() {
    let full = |pairs: &[(&str, &str)]| -> BTreeMap<String, String> { pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect() };
    let kn = full(&[("PID", "1"), ("size", "2"), ("daddr", "3"), ("saddr", "4"), ("dport", "5"), ("sport", "6"), ("seqnum", "7"), ("connid", "8"), ("provider", "x"), ("lost", "9"), ("hb", "1"), ("sumun_collector", "1")]);
    let six: Vec<String> = ["PID", "daddr", "dport", "saddr", "size", "sport"].into_iter().map(String::from).collect();
    for id in [13, 29] {
        assert_eq!(keep_fields(KN, id, kn.clone()).map(|m| m.keys().cloned().collect::<Vec<_>>()), Some(six.clone()), "KN {id} 칸 목록");
    }
    for id in [14, 15, 16, 17, 18, 30, 31, 32, 34, 49, 9999] {
        assert_eq!(keep_fields(KN, id, kn.clone()), None, "KN 목록 밖 Id {id}");
    }
}

// k4 C7·D-K2: 끝 뒤에 온 13은 안 보내고 "계정 모름"에도 안 셈
#[test]
fn k4_c7_unsent_close_is_not_counted_unknown() {
    let k1 = a4([192, 0, 2, 10]);
    let k2 = a4([192, 0, 2, 11]);
    let mut o = Owners::new();
    o.learn(800, A, 0);
    o.route(&kn(12, 800, &k1, 443, 50001), 10);
    o.route(&kn(12, 800, &k2, 443, 50002), 11);
    assert_eq!(o.route(&kn(13, 800, &k1, 443, 50001), 12), acct(A), "긍정 전제: 끝 전 13은 A");
    o.route(&end(800), 20);
    let u0 = o.unknown();
    assert_eq!(o.route(&kn(13, 800, &k2, 443, 50002), 30), None, "끝 뒤 13 → 안 감");
    assert_eq!(o.unknown(), u0, "끝 뒤 13은 모름에 안 셈");
    o.route(&kn(12, 999, &k1, 443, 50003), 40);
    assert_eq!(o.unknown(), u0 + 1, "긍정 전제: 모르는 PID의 12는 모름 +1");
}

// k6 C6·C12: 열쇠 상한(오래된 것부터 밀림), 같은 13 두 번째는 안 감
#[test]
fn k6_c6_c12_key_cap_and_duplicate_close() {
    let d = a4([192, 0, 2, 20]);
    let mut o = Owners::new();
    o.learn(900, A, 0);
    let n = MAX_CONN_KEYS + 1;
    let sport = |i: usize| -> (u32, u16) { (900 + (i / 60_000) as u32, 1 + (i % 60_000) as u16) };
    for i in 0..n {
        let (pid, sp) = sport(i);
        if pid != 900 {
            o.learn(pid, A, 0);
        }
        assert_eq!(o.route(&kn(12, pid, &d, 443, sp), 10), acct(A), "긍정 전제: 열기 {i}");
    }
    let (p0, s0) = sport(0);
    assert_eq!(o.route(&kn(13, p0, &d, 443, s0), 20), None, "상한을 넘어 밀린 첫 열쇠의 13 → 안 감");
    let (pl, sl) = sport(n - 1);
    assert_eq!(o.route(&kn(13, pl, &d, 443, sl), 21), acct(A), "마지막 열쇠의 13 → A");
    assert_eq!(o.route(&kn(13, pl, &d, 443, sl), 22), None, "같은 13 두 번째 → 안 감");
}

// k7 C10: 주소 꼴 — ::ffff: 열기와 IPv4 끊김은 같은 연결, sport·주소가 다르거나 해석 못 하면 안 감
#[test]
fn k7_c10_address_forms() {
    let mut o = Owners::new();
    o.learn(1000, A, 0);
    let mapped = a6([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 0, 2, 5]);
    assert_eq!(o.route(&kn(28, 1000, &mapped, 443, 5), 10), acct(A), "긍정 전제: IPv6 열기(::ffff:192.0.2.5)");
    assert_eq!(o.route(&kn(13, 1000, &a4([192, 0, 2, 6]), 443, 5), 11), None, "다른 주소의 13 → 안 감");
    assert_eq!(o.route(&kn(13, 1000, &a4([192, 0, 2, 5]), 443, 6), 12), None, "sport만 다른 13 → 안 감");
    assert_eq!(o.route(&kn(13, 1000, &a4([192, 0, 2, 5]), 443, 5), 13), acct(A), "IPv4 13(같은 연결) → A");
    let v6 = a6([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    assert_eq!(o.route(&kn(12, 1000, &a4([192, 0, 2, 7]), 80, 7), 20), acct(A), "긍정 전제: IPv4 열기");
    assert_eq!(o.route(&kn(29, 1000, &a6([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 0, 2, 7]), 80, 7), 21), acct(A), "IPv4 열기 → ::ffff: 29 → A");
    assert_eq!(o.route(&kn(26, 1000, &v6, 443, 8), 30), acct(A), "긍정 전제: IPv6 보냄");
    assert_eq!(o.route(&kn(13, 1000, &v6, 443, 8), 31), None, "13에 32자 16진(v6 꼴) → 안 감");
    assert_eq!(o.route(&kn(29, 1000, &a4([192, 0, 2, 9]), 443, 8), 32), None, "29에 십진(v4 꼴) → 안 감");
    assert_eq!(o.route(&kn(29, 1000, &v6, 443, 8), 33), acct(A), "긍정 전제: 바른 29 → A");
}

// k8 C11: UDP 뒤의 13, 같은 계정 다른 PID의 13은 안 감
#[test]
fn k8_c11_udp_and_other_pid_close() {
    let d = a4([192, 0, 2, 30]);
    let mut o = Owners::new();
    o.learn(1100, A, 0);
    o.learn(1101, A, 0);
    assert_eq!(o.route(&kn(42, 1100, &d, 53, 40000), 10), acct(A), "긍정 전제: UDP 보냄");
    assert_eq!(o.route(&kn(13, 1100, &d, 53, 40000), 11), None, "UDP 뒤 13 → 안 감");
    assert_eq!(o.route(&kn(12, 1100, &d, 443, 40001), 20), acct(A), "긍정 전제: TCP 열기");
    assert_eq!(o.route(&kn(13, 1101, &d, 443, 40001), 21), None, "다른 PID(같은 계정)의 13 → 안 감");
    assert_eq!(o.route(&kn(13, 1100, &d, 443, 40001), 22), acct(A), "긍정 전제: 연 PID의 13 → A");
}

// k9: 이벤트를 놓쳐 기억을 버리면(clear) 그 전 열쇠의 13은 안 감
#[test]
fn k9_clear_forgets_keys() {
    let d = a4([192, 0, 2, 40]);
    let mut o = Owners::new();
    o.learn(1200, A, 0);
    assert_eq!(o.route(&kn(12, 1200, &d, 443, 41000), 10), acct(A), "긍정 전제: 열기");
    o.clear();
    o.learn(1200, A, 20);
    assert_eq!(o.route(&kn(13, 1200, &d, 443, 41000), 30), None, "놓침 뒤 옛 열쇠의 13 → 안 감");
    assert_eq!(o.route(&kn(12, 1200, &d, 443, 41001), 40), acct(A), "긍정 전제: 새 열기");
    assert_eq!(o.route(&kn(13, 1200, &d, 443, 41001), 41), acct(A), "긍정 전제: 새 열쇠의 13 → A");
}
