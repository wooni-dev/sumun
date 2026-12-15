// [NET-13] 줄이 생긴 뒤 온 DNS 답으로 빈 이름 채우기(docs/ai/net8-cases.md P22·P23~P26·P28~P33, progress.md "[NET-13] 계획" D-P8·D-P9·D-P10 (가), D-Q1~D-Q4)
// - 같은 PID·같은 세대의 답만, 이름이 빈 줄만 채운다. 세대가 바뀌면(KP 1·KP 2·목록 이름 새 세대) 옛 줄은 그 뒤 답으로 채우지 않는다
// - 채우면 name·rev만 바뀐다. 멈춤 중에는 채우지 않고 재개 뒤 반영
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use sumun::core::net_client_win::Sink;
use sumun::core::net_link::{ConnView, NetLink};
use sumun::core::netconn::{ConnRow, Limits, RawEvent, Table};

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
/// 주소 n번(192.0.2.(n+1))
fn ip(n: u32) -> String {
    format!("192.0.2.{}", n + 1)
}
fn tcp(id: u32, pid: u32, n: u32, sport: u16, size: u64) -> RawEvent {
    let a = u32::from_le_bytes([192, 0, 2, (n + 1) as u8]).to_string();
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, id, 4, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", a), ("dport", be(80)), ("sport", be(sport))])
}
fn open(pid: u32, n: u32) -> RawEvent {
    tcp(12, pid, n, 20000 + n as u16, 0)
}
fn open_s(pid: u32, n: u32, sport: u16) -> RawEvent {
    tcp(12, pid, n, sport, 0)
}
fn sent(pid: u32, n: u32, size: u64) -> RawEvent {
    tcp(10, pid, n, 20000 + n as u16, size)
}
fn dns_raw(pid: u32, name: &str, results: &str) -> RawEvent {
    ev(DNS, 3008, pid, &[("QueryName", name.to_string()), ("QueryResults", results.to_string())])
}
fn dns(pid: u32, n: u32, name: &str) -> RawEvent {
    dns_raw(pid, name, &format!("{};", ip(n)))
}
fn table() -> Table {
    Table::new(Limits::default())
}
fn feed(t: &mut Table, evs: impl IntoIterator<Item = RawEvent>) {
    for e in evs {
        t.push(&e);
    }
}
fn rows_of(t: &Table, pid: u32) -> Vec<ConnRow> {
    t.conns().into_iter().filter(|r| r.pid == pid).collect()
}
fn by_id(t: &Table, id: u64) -> Option<ConnRow> {
    t.conns().into_iter().find(|r| r.id == id)
}

// t1 P23: 다른 PID의 답은 안 붙음 / 같은 PID의 답은 채움·rev 커짐·이어 받기에 나옴
#[test]
fn t1_p23_only_same_pid_answer_fills() {
    let mut t = table();
    feed(&mut t, [start(7600, "p.exe"), start(7601, "q.exe"), open(7600, 1)]);
    let r0 = rows_of(&t, 7600)[0].clone();
    assert_eq!(r0.name, None, "긍정 전제: 줄은 이름 없이 생김");
    feed(&mut t, [dns(7601, 1, "bank.example")]);
    let r1 = by_id(&t, r0.id).unwrap();
    assert_eq!((r1.name.clone(), r1.rev), (None, r0.rev), "다른 PID 답 → 이름·rev 그대로: {r1:?}");
    feed(&mut t, [dns(7600, 1, "p.example")]);
    let r2 = by_id(&t, r0.id).unwrap();
    assert_eq!(r2.name.as_deref(), Some("p.example"), "같은 PID 답 → 채움: {r2:?}");
    assert_eq!(r2.rev > r0.rev, true, "rev 커짐: {} → {}", r0.rev, r2.rev);
    let got: Vec<u64> = t.changed_since(r0.rev, |_| true).iter().map(|r| r.id).collect();
    assert_eq!(got.contains(&r0.id), true, "page(after=옛 rev)에 그 줄: {got:?}");
}

// t2 P24: 옛 세대 줄은 새 세대의 답으로 안 채움(시작 기록 세대·목록 이름 세대)
#[test]
fn t2_p24_old_generation_row_is_not_filled() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe"), open(7600, 1)]);
    let id_a = rows_of(&t, 7600)[0].id;
    feed(&mut t, [stop(7600)]);
    let a = by_id(&t, id_a).unwrap(); // NET-15: KP 2가 줄을 끝내며 rev를 올리므로 그 뒤 줄을 기준으로 봄
    feed(&mut t, [start(7600, "b.exe"), open(7600, 1), dns(7600, 1, "b.example")]);
    let rows = rows_of(&t, 7600);
    let b = rows.iter().find(|r| r.prog == "b.exe").cloned();
    assert_eq!(b.and_then(|r| r.name), Some("b.example".to_string()), "긍정 전제: b의 줄은 채움: {rows:?}");
    let a2 = by_id(&t, a.id).unwrap();
    assert_eq!((a2.prog.as_str(), a2.name.clone(), a2.rev), ("a.exe", None, a.rev), "a 줄 이름·rev 그대로: {a2:?}");
    // 변형: 목록 이름 세대
    let mut t = table();
    t.proc_name(7700, "l.exe");
    feed(&mut t, [open(7700, 2)]);
    let l0 = rows_of(&t, 7700)[0].clone();
    assert_eq!(l0.listed, true, "긍정 전제: 목록 이름 줄");
    feed(&mut t, [stop(7700)]);
    let l = by_id(&t, l0.id).unwrap();
    feed(&mut t, [start(7700, "c.exe"), open(7700, 2), dns(7700, 2, "c.example")]);
    let rows = rows_of(&t, 7700);
    assert_eq!(rows.iter().find(|r| r.prog == "c.exe").and_then(|r| r.name.clone()), Some("c.example".to_string()), "긍정 전제: c 줄 채움: {rows:?}");
    let l2 = by_id(&t, l.id).unwrap();
    assert_eq!((l2.name.clone(), l2.rev), (None, l.rev), "목록 이름 옛 줄 그대로: {l2:?}");
}

// t3 P25: 시작 기록 없는 줄(세대 0) → KP 2 → (KP 1 놓침) 답 → 옛 줄 채움 0
#[test]
fn t3_p25_generation_zero_row_after_end_is_not_filled() {
    let mut t = table();
    feed(&mut t, [open(7600, 1), open(7601, 1)]);
    let old0 = rows_of(&t, 7600)[0].clone();
    assert_eq!(old0.prog, "(pid 7600)", "긍정 전제: 세대 0 줄");
    feed(&mut t, [stop(7600)]);
    let old = by_id(&t, old0.id).unwrap(); // NET-15: KP 2 뒤 줄을 기준으로 봄
    feed(&mut t, [dns(7600, 1, "new.example"), dns(7601, 1, "other.example")]);
    let o2 = by_id(&t, old.id).unwrap();
    assert_eq!((o2.name.clone(), o2.rev), (None, old.rev), "끝난 세대 0 줄은 새 프로그램 답으로 안 채움: {o2:?}");
    assert_eq!(rows_of(&t, 7601)[0].name.as_deref(), Some("other.example"), "긍정 전제: 끝나지 않은 세대 0 줄은 채움");
}

// t4 P26: 끝난 프로세스의 늦은 답 → 기존 줄 채움 0(D-P9 (가))
#[test]
fn t4_p26_late_answer_after_end_does_not_fill() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe"), start(7601, "b.exe"), open(7600, 1), open(7601, 1)]);
    let id_a = rows_of(&t, 7600)[0].id;
    feed(&mut t, [stop(7600)]);
    let a = by_id(&t, id_a).unwrap(); // NET-15: KP 2 뒤 줄을 기준으로 봄
    feed(&mut t, [dns(7600, 1, "late.example"), dns(7601, 1, "b.example")]);
    let a2 = by_id(&t, a.id).unwrap();
    assert_eq!((a2.name.clone(), a2.rev), (None, a.rev), "KP 2 뒤 답은 안 채움: {a2:?}");
    assert_eq!(rows_of(&t, 7601)[0].name.as_deref(), Some("b.example"), "긍정 전제: 살아 있는 PID 줄은 채움");
}

// t5 P28: 채운 줄에 다른 이름 답 1,000번 → 이름·rev 그대로, 같은 이름 다시 → rev 그대로(D-P10 (가))
#[test]
fn t5_p28_filled_name_is_kept() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe"), open(7600, 1), dns(7600, 1, "first.example")]);
    let r1 = rows_of(&t, 7600)[0].clone();
    assert_eq!(r1.name.as_deref(), Some("first.example"), "긍정 전제: 처음 답으로 채움");
    for i in 0..1000 {
        feed(&mut t, [dns(7600, 1, &format!("n{i}.update.example"))]);
    }
    let r2 = by_id(&t, r1.id).unwrap();
    assert_eq!((r2.name.clone(), r2.rev), (r1.name.clone(), r1.rev), "다른 이름 답 → 그대로: {r2:?}");
    feed(&mut t, [dns(7600, 1, "first.example")]);
    assert_eq!(by_id(&t, r1.id).unwrap().rev, r1.rev, "같은 이름 다시 → rev 그대로");
}

// t6 P29: 한 답이 건드리는 줄 ≤ 그 (PID 세대, 주소) 줄 — 표 전체 훑기 0(대리 지표 fill_touches)
#[test]
fn t6_p29_fill_cost_is_bounded_by_matching_rows() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe")]);
    for i in 0..10_000u32 {
        t.push(&open_s(7600, i % 64, 1024 + i as u16));
    }
    assert_eq!(t.len(), 10_000, "긍정 전제: 줄 1만 개");
    for i in 0..10_000u32 {
        t.push(&dns(7600, i % 64, &format!("h{}.example", i % 64)));
    }
    let named = t.conns().iter().filter(|r| r.name.is_some()).count();
    assert_eq!(named, 10_000, "긍정 전제: 모든 줄 채움");
    let touches = t.fill_touches();
    assert_eq!(touches >= 1, true, "긍정 전제: 채우기를 셈: {touches}");
    assert_eq!(touches <= 10_000, true, "건드린 줄 누계 ≤ 줄 수(답 1만 번에도): {touches}");
}

// t7 P31: 지운 줄은 되살리지 않음
#[test]
fn t7_p31_evicted_row_is_not_revived() {
    let mut t = Table::new(Limits { max_conns: 3, ..Limits::default() });
    feed(&mut t, [start(7600, "a.exe"), open_s(7600, 1, 1001), open_s(7600, 2, 1002), open_s(7600, 1, 1003), open_s(7600, 3, 1004)]);
    assert_eq!((t.len(), t.evicted(), by_id(&t, 1).is_none()), (3, 1, true), "긍정 전제: id 1 지움");
    feed(&mut t, [dns(7600, 1, "x.example")]);
    assert_eq!((t.len(), t.evicted()), (3, 1), "줄 수·지운 줄 수 그대로");
    assert_eq!(by_id(&t, 1).is_none(), true, "id 1 되살림 0");
    assert_eq!(t.changed_since(0, |_| true).iter().any(|r| r.id == 1), false, "창이 받는 줄에 id 1 0");
    assert_eq!(by_id(&t, 3).and_then(|r| r.name), Some("x.example".to_string()), "긍정 전제: 남은 같은 열쇠 줄은 채움");
}

// t8 P32: 채우기는 name·rev만 바꿈, 합계와 그 rev 그대로
#[test]
fn t8_p32_fill_changes_only_name_and_rev() {
    let mut t = table();
    t.push_at(&start(7600, "a.exe"), 5);
    t.push_at(&open(7600, 1), 1_700_000_000_000);
    t.push_at(&sent(7600, 1, 10), 1_700_000_000_001);
    let before = rows_of(&t, 7600)[0].clone();
    let progs0 = t.programs_between(0, u64::MAX);
    t.push_at(&dns(7600, 1, "a.example"), 1_700_000_000_002);
    let after = rows_of(&t, 7600)[0].clone();
    assert_eq!(after.name.as_deref(), Some("a.example"), "긍정 전제: 채움");
    let same = |r: &ConnRow| (r.id, r.started, r.sent, r.recv, r.prog.clone(), r.path.clone(), r.pid, r.listed);
    assert_eq!(same(&after), same(&before), "다른 칸 그대로");
    assert_eq!(after.rev > before.rev, true, "rev 커짐");
    assert_eq!(t.programs_between(0, u64::MAX), progs0, "합계와 그 rev 그대로");
    let got: Vec<u64> = t.changed_since(before.rev, |_| true).iter().map(|r| r.id).collect();
    assert_eq!(got, vec![before.id], "끝까지 이어 받으면 채운 줄이 옴");
}

fn link() -> (NetLink, Arc<AtomicBool>) {
    let p = Arc::new(AtomicBool::new(false));
    let q = p.clone();
    (NetLink::new(move || q.load(Ordering::SeqCst)), p)
}
fn view_of(l: &NetLink, pid: u32) -> Vec<ConnView> {
    l.page(0).rows.into_iter().filter(|r| r.pid == pid).collect()
}

// t9 P22·D-P8 (가): 멈춤 중 답 → 줄 그대로, 재개 뒤 채움
#[test]
fn t9_p22_pause_defers_fill() {
    let (l, paused) = link();
    l.event(start(7600, "a.exe"));
    l.event(open(7600, 1));
    let before = view_of(&l, 7600);
    assert_eq!(before.len(), 1, "긍정 전제: 줄 1개");
    paused.store(true, Ordering::SeqCst);
    l.event(dns(7600, 1, "p.example"));
    let during = view_of(&l, 7600);
    assert_eq!((during[0].peer.as_str(), during[0].rev), (before[0].peer.as_str(), before[0].rev), "멈춤 중 peer·rev 그대로: {during:?}");
    paused.store(false, Ordering::SeqCst);
    let after = view_of(&l, 7600);
    assert_eq!(after[0].peer.as_str(), "p.example:80", "재개 뒤 채움: {after:?}");
    assert_eq!(after[0].rev > before[0].rev, true, "재개 뒤 rev 커짐");
}

// t10 P33: 채운 이름 글자는 처음 붙일 때와 같은 규칙
#[test]
fn t10_p33_filled_name_text_rules() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe"), open(7600, 1), open(7600, 2), open(7600, 3)]);
    let long = format!("{}.example", "a".repeat(300));
    feed(&mut t, [dns(7600, 1, "Example.COM."), dns(7600, 2, &long), dns(7600, 3, "a\u{202e}b.example")]);
    let rows = rows_of(&t, 7600);
    let name = |n: u32| rows.iter().find(|r| r.addr.to_string() == ip(n)).and_then(|r| r.name.clone());
    assert_eq!(name(1).as_deref(), Some("example.com"), "소문자·끝 점 없음: {rows:?}");
    let ln = name(2).unwrap_or_default();
    assert_eq!((ln.chars().count() <= 254, ln.ends_with('…')), (true, true), "300자는 잘림: {} 글자", ln.chars().count());
    assert_eq!(name(3).as_deref(), Some("a\u{202e}b.example"), "숨은 문자는 글자 그대로(화면이 ⟨U+202E⟩로)");
}

// t11 P30 앞 절반: 이미 채운 이름은 DNS 기억 밀어내기 뒤에도 남음
#[test]
fn t11_p30_filled_name_survives_dns_eviction() {
    let mut t = table();
    feed(&mut t, [start(7600, "v.exe"), start(7601, "x.exe"), open(7600, 1), dns(7600, 1, "victim.example")]);
    let v = rows_of(&t, 7600)[0].clone();
    assert_eq!(v.name.as_deref(), Some("victim.example"), "긍정 전제: 피해 줄 채움");
    for k in 0..79u32 {
        let results: String = (0..64u32).map(|j| format!("198.51.{}.{};", (k * 64 + j) / 250, (k * 64 + j) % 250 + 1)).collect();
        t.push(&dns_raw(7601, "flood.example", &results));
    }
    assert_eq!(by_id(&t, v.id).unwrap().name.as_deref(), Some("victim.example"), "밀어내기 뒤에도 그대로");
}
