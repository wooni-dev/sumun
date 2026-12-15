// [NET-15] 끝난 연결(progress.md "[NET-15] 계획" D-H1~D-H7)
// - 끝남: KP 2(프로그램 끝)·KP 1(같은 PID 새 시작)·KN 13/29(TCP 끊김)·UDP 마지막 이벤트 뒤 60초 조용(`Table::tick`)
// - 끝나면 ended = 끝 시각(UDP는 마지막 이벤트 시각)·새 rev, 열쇠 색인에서 빠져 같은 연결이 다시 오면 새 줄
// - 멈춤 중에는 UDP 조용함을 세지 않음, 끝난 줄은 이름·크기가 그 뒤 바뀌지 않음
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use sumun::core::net_client_win::Sink;
use sumun::core::net_link::NetLink;
use sumun::core::netconn::{ConnRow, Limits, Proto, RawEvent, Table};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const DNS: &str = "Microsoft-Windows-DNS-Client";

fn ev(provider: &str, id: u32, header_pid: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid, data }
}
fn start(pid: u32, prog: &str) -> RawEvent {
    ev(KP, 1, 4, &[("ProcessID", pid.to_string()), ("ImageName", format!(r"\Device\HarddiskVolume9\Test\{prog}"))])
}
fn stop(pid: u32) -> RawEvent {
    ev(KP, 2, 4, &[("ProcessID", pid.to_string()), ("ImageName", String::new())])
}
fn be(p: u16) -> String {
    p.swap_bytes().to_string()
}
// IPv4 TCP·UDP: 상대 192.0.2.(n+1):80, 원본 포트 20000+n
fn net4(id: u32, pid: u32, n: u32, size: u64) -> RawEvent {
    let a = u32::from_le_bytes([192, 0, 2, (n + 1) as u8]).to_string();
    ev(KN, id, 4, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", a), ("dport", be(80)), ("sport", be(20000 + n as u16))])
}
// IPv6 TCP: 상대 2001:db8::(n+1):443
fn net6(id: u32, pid: u32, n: u32, size: u64) -> RawEvent {
    let a = format!("20010db8{}{:04x}", "0".repeat(20), n + 1);
    ev(KN, id, 4, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", a), ("dport", be(443)), ("sport", be(30000 + n as u16))])
}
fn dns(pid: u32, n: u32, name: &str) -> RawEvent {
    ev(DNS, 3008, pid, &[("QueryName", name.to_string()), ("QueryResults", format!("192.0.2.{};", n + 1))])
}
fn table() -> Table {
    Table::new(Limits::default())
}
fn at(t: &mut Table, ms: u64, evs: impl IntoIterator<Item = RawEvent>) {
    for e in evs {
        t.push_at(&e, ms);
    }
}
fn rows_of(t: &Table, pid: u32) -> Vec<ConnRow> {
    t.conns().into_iter().filter(|r| r.pid == pid).collect()
}
fn by_id(t: &Table, id: u64) -> Option<ConnRow> {
    t.conns().into_iter().find(|r| r.id == id)
}

// h1 D-H1 ①·D-H2: KP 2 → 그 PID의 살아 있는 줄 모두 끝(ended = KP 2 받은 시각, 새 rev), 다른 PID는 그대로
#[test]
fn h1_process_end_ends_its_rows() {
    let mut t = table();
    at(&mut t, 1_000, [start(7600, "notion.exe"), start(7601, "curl.exe"), net4(12, 7600, 1, 0), net4(12, 7600, 2, 0), net4(12, 7601, 3, 0)]);
    let before = rows_of(&t, 7600);
    assert_eq!(before.len(), 2, "긍정 전제: 7600 줄 2개: {before:?}");
    assert_eq!(before.iter().all(|r| r.ended == 0), true, "긍정 전제: 처음엔 살아 있음(ended 0): {before:?}");
    at(&mut t, 5_000, [stop(7600)]);
    let after = rows_of(&t, 7600);
    assert_eq!(after.iter().map(|r| r.ended).collect::<Vec<_>>(), [5_000, 5_000], "KP 2 시각으로 끝: {after:?}");
    for (a, b) in before.iter().zip(after.iter()) {
        assert_eq!(b.rev > a.rev, true, "끝나면 새 rev: {a:?} → {b:?}");
    }
    assert_eq!(rows_of(&t, 7601).iter().map(|r| r.ended).collect::<Vec<_>>(), [0], "다른 PID 줄은 살아 있음");
}

// h2 D-H1 ③·D-H3: KN 13 → 그 TCP 줄 끝, 같은 열쇠가 다시 오면 새 줄(새 id·ended 0), 옛 줄 크기 그대로
#[test]
fn h2_tcp4_disconnect_ends_row_and_reuse_makes_new_row() {
    let mut t = table();
    at(&mut t, 1_000, [start(7600, "a.exe"), net4(12, 7600, 1, 0), net4(10, 7600, 1, 100)]);
    let a = rows_of(&t, 7600)[0].clone();
    at(&mut t, 2_000, [net4(13, 7600, 1, 0)]);
    let a2 = by_id(&t, a.id).map(|r| (r.ended, r.sent, r.rev > a.rev));
    assert_eq!(a2, Some((2_000, 100, true)), "13으로 끝·크기 그대로·새 rev: {a2:?}");
    at(&mut t, 3_000, [net4(12, 7600, 1, 0), net4(10, 7600, 1, 7)]);
    let rows = rows_of(&t, 7600);
    assert_eq!(rows.len(), 2, "같은 열쇠 다시 → 새 줄: {rows:?}");
    let b = rows.iter().find(|r| r.id != a.id).map(|b| (b.ended, b.sent, b.started));
    assert_eq!(b, Some((0, 7, 3_000)), "새 줄은 살아 있고 크기 7·시작 3,000: {rows:?}");
    assert_eq!(by_id(&t, a.id).map(|r| (r.ended, r.sent)), Some((2_000, 100)), "옛 줄 그대로");
}

// h3 D-H1 ③: KN 29(IPv6 끊김)도 같음
#[test]
fn h3_tcp6_disconnect_ends_row() {
    let mut t = table();
    at(&mut t, 1_000, [start(7600, "a.exe"), net6(28, 7600, 1, 0), net6(26, 7600, 1, 40)]);
    let a = rows_of(&t, 7600)[0].clone();
    assert_eq!((a.proto, a.sent), (Proto::Tcp, 40), "긍정 전제: IPv6 TCP 줄");
    at(&mut t, 2_500, [net6(29, 7600, 1, 0)]);
    assert_eq!(by_id(&t, a.id).map(|r| r.ended), Some(2_500), "29로 끝");
    at(&mut t, 3_000, [net6(26, 7600, 1, 5)]);
    let rows = rows_of(&t, 7600);
    assert_eq!(rows.iter().filter(|r| r.ended == 0 && r.sent == 5).count(), 1, "다시 보냄 → 새 줄: {rows:?}");
}

// h4: 줄 없는 열쇠의 13 → 줄을 만들지 않음·버린 수 그대로, PID 없는 13 → 버린 수 +1
#[test]
fn h4_disconnect_without_row_or_with_bad_fields() {
    let mut t = table();
    at(&mut t, 1_000, [start(7600, "a.exe"), net4(12, 7600, 1, 0)]);
    assert_eq!(t.len(), 1, "긍정 전제: 줄 1개");
    at(&mut t, 2_000, [net4(13, 7600, 9, 0)]);
    assert_eq!((t.len(), t.dropped()), (1, 0), "줄 없는 열쇠의 13은 줄 0·버림 0");
    assert_eq!(rows_of(&t, 7600)[0].ended, 0, "다른 열쇠 줄은 살아 있음");
    let mut bad = net4(13, 7600, 1, 0);
    bad.data.remove("PID");
    at(&mut t, 2_000, [bad]);
    assert_eq!(t.dropped(), 1, "PID 없는 13은 버림 +1");
    assert_eq!(rows_of(&t, 7600)[0].ended, 0, "틀린 13은 줄을 끝내지 않음");
}

// h5 D-H1 ④·D-H2·D-H7: UDP는 마지막 이벤트 뒤 60초 조용하면 끝(ended = 마지막 이벤트 시각), TCP는 조용해도 살아 있음
#[test]
fn h5_udp_quiet_60s_ends_tcp_stays() {
    let mut t = table();
    at(&mut t, 500, [start(7600, "a.exe"), net4(42, 7600, 1, 30), net4(12, 7600, 2, 0)]);
    at(&mut t, 1_000, [net4(43, 7600, 1, 60)]);
    let rows = rows_of(&t, 7600);
    let (Some(u), Some(c)) = (rows.iter().find(|r| r.proto == Proto::Udp).cloned(), rows.iter().find(|r| r.proto == Proto::Tcp).cloned()) else {
        assert_eq!(rows.len(), 2, "긍정 전제: UDP·TCP 줄: {rows:?}");
        return;
    };
    t.tick(60_999);
    assert_eq!(by_id(&t, u.id).map(|r| r.ended), Some(0), "60초 안: 살아 있음");
    t.tick(61_000);
    let u2 = by_id(&t, u.id).map(|r| (r.ended, r.rev > u.rev));
    assert_eq!(u2, Some((1_000, true)), "60초 조용 → 끝(마지막 이벤트 시각)·새 rev: {u2:?}");
    t.tick(600_000);
    assert_eq!(by_id(&t, c.id).map(|r| r.ended), Some(0), "TCP는 10분 조용해도 살아 있음");
}

// h6 D-H4: 멈춤 중에는 UDP 조용함을 세지 않음, 풀린 뒤 첫 tick 시각부터 다시 셈
#[test]
fn h6_pause_does_not_count_udp_quiet() {
    let mut t = table();
    at(&mut t, 1_000, [start(7600, "a.exe"), net4(42, 7600, 1, 30)]);
    let u = rows_of(&t, 7600)[0].clone();
    t.set_hold(true);
    t.tick(500_000);
    assert_eq!(by_id(&t, u.id).map(|r| r.ended), Some(0), "멈춤 중: 살아 있음");
    t.set_hold(false);
    t.tick(600_000);
    t.tick(659_999);
    assert_eq!(by_id(&t, u.id).map(|r| r.ended), Some(0), "풀린 뒤 60초 안: 살아 있음");
    t.tick(660_000);
    assert_eq!(by_id(&t, u.id).map(|r| r.ended > 0), Some(true), "풀린 뒤 60초 조용 → 끝");
}

// h7 D-H1 ②: 같은 PID의 새 시작(끝을 놓침) → 옛 줄 끝. 목록 이름과 같은 이름의 시작(P5 — 같은 프로세스)은 안 끝냄
#[test]
fn h7_new_start_ends_old_rows_but_listed_same_name_does_not() {
    let mut t = table();
    at(&mut t, 1_000, [start(7600, "a.exe"), net4(12, 7600, 1, 0)]);
    let a = rows_of(&t, 7600)[0].clone();
    at(&mut t, 2_000, [start(7600, "b.exe")]);
    assert_eq!(by_id(&t, a.id).map(|r| r.ended), Some(2_000), "새 시작 → 옛 줄 끝");
    let mut t = table();
    t.proc_name(7700, "l.exe");
    at(&mut t, 1_000, [net4(12, 7700, 1, 0)]);
    let l = rows_of(&t, 7700)[0].clone();
    assert_eq!(l.listed, true, "긍정 전제: 목록 이름 줄");
    at(&mut t, 2_000, [start(7700, "l.exe")]);
    assert_eq!(by_id(&t, l.id).map(|r| (r.ended, r.rev)), Some((0, l.rev)), "같은 이름 시작은 안 끝냄·rev 그대로");
}

// h8 D-H3: 끝난 옛 줄을 상한으로 지워도 같은 열쇠의 새 줄 색인은 남음
#[test]
fn h8_evicting_ended_row_keeps_new_row_key() {
    let mut t = Table::new(Limits { max_conns: 3, ..Limits::default() });
    at(&mut t, 1_000, [start(7600, "a.exe"), net4(12, 7600, 1, 0)]);
    let a = rows_of(&t, 7600)[0].clone();
    at(&mut t, 2_000, [net4(13, 7600, 1, 0), net4(12, 7600, 1, 0)]);
    let b = rows_of(&t, 7600).into_iter().find(|r| r.id != a.id).map(|r| r.id);
    assert_eq!(b.is_some(), true, "13 뒤 같은 열쇠 → 새 줄 B");
    let b = b.unwrap_or(0);
    at(&mut t, 3_000, [net4(12, 7600, 2, 0), net4(12, 7600, 3, 0)]);
    assert_eq!((by_id(&t, a.id).is_none(), t.evicted()), (true, 1), "긍정 전제: 옛 줄 A가 밀려남");
    at(&mut t, 4_000, [net4(10, 7600, 1, 9)]);
    assert_eq!(t.len(), 3, "같은 열쇠 보냄은 새 줄을 만들지 않음");
    assert_eq!(by_id(&t, b).map(|r| r.sent), Some(9), "B에 더함");
}

fn link() -> (NetLink, Arc<AtomicBool>) {
    let p = Arc::new(AtomicBool::new(false));
    let q = p.clone();
    (NetLink::new(move || q.load(Ordering::SeqCst)), p)
}
fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// h9 D-H2·D-H3: 창 보기 — KP 2 뒤 page(앞 rev)에 그 줄, ended > 0(받은 시각), 살아 있는 줄은 0, 끝난 줄에 늦은 DNS 답 → 이름 그대로
#[test]
fn h9_view_carries_ended_and_late_answer_keeps_name() {
    let (l, _) = link();
    l.event(start(7600, "a.exe"));
    l.event(start(7601, "b.exe"));
    l.event(net4(12, 7600, 1, 0));
    l.event(net4(12, 7601, 2, 0));
    let p0 = l.page(0);
    assert_eq!(p0.rows.len(), 2, "긍정 전제: 줄 2개");
    assert_eq!(p0.rows.iter().all(|r| r.ended == 0), true, "긍정 전제: 살아 있는 줄은 ended 0: {:?}", p0.rows);
    let after = p0.rows.iter().map(|r| r.rev).max().unwrap_or(0);
    let t0 = now_ms();
    l.event(stop(7600));
    let t1 = now_ms();
    let p1 = l.page(after);
    let r = p1.rows.iter().find(|r| r.pid == 7600).cloned();
    assert_eq!(r.as_ref().map(|r| r.ended >= t0 && r.ended <= t1), Some(true), "page(앞 rev)에 끝난 줄·ended는 받은 시각 [{t0}, {t1}]: {:?}", p1.rows);
    assert_eq!(p1.rows.iter().any(|r| r.pid == 7601), false, "살아 있는 줄은 다시 안 옴");
    l.event(dns(7600, 1, "late.example"));
    let all = l.conns();
    assert_eq!(all.iter().find(|r| r.pid == 7600).map(|r| r.name.clone()), Some(None), "끝난 줄은 늦은 답으로 이름 안 바뀜: {all:?}");
}
