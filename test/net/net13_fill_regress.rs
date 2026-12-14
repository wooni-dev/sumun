// [NET-13] 회귀(구현 전에도 통과 — O9): 채우기를 더해도 지금 동작이 그대로인지(docs/ai/net8-cases.md P26 뒤·P30 뒤 절반·P34)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;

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
fn open(pid: u32, n: u32) -> RawEvent {
    let a = u32::from_le_bytes([192, 0, 2, (n + 1) as u8]).to_string();
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, 12, 4, &[("PID", pid.to_string()), ("size", "0".into()), ("daddr", a), ("dport", be(80)), ("sport", be(20000 + n as u16))])
}
fn dns_raw(pid: u32, name: &str, results: &str) -> RawEvent {
    ev(DNS, 3008, pid, &[("QueryName", name.to_string()), ("QueryResults", results.to_string())])
}
fn dns(pid: u32, n: u32, name: &str) -> RawEvent {
    dns_raw(pid, name, &format!("192.0.2.{};", n + 1))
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

// r1 P26 뒤: KP 2 → KP 1 새 세대 → 새 줄에 옛 답 이름 0(KP 1이 기억 지움)
#[test]
fn r1_p26_new_generation_row_gets_no_old_answer() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe"), dns(7600, 1, "old.example"), open(7600, 1)]);
    assert_eq!(rows_of(&t, 7600)[0].name.as_deref(), Some("old.example"), "긍정 전제: 답 뒤 생긴 줄은 이름");
    feed(&mut t, [dns(7600, 2, "late.example"), stop(7600), start(7600, "b.exe"), open(7600, 2)]);
    let rows = rows_of(&t, 7600);
    let b = rows.iter().find(|r| r.prog == "b.exe").cloned();
    assert_eq!(b.map(|r| r.name), Some(None), "새 세대 줄에 옛 답 이름 0: {rows:?}");
}

// r2 P30 뒤 절반: DNS 기억(4,096)을 넘긴 뒤 새로 생긴 피해 줄은 이름 없음(지금처럼)
#[test]
fn r2_p30_row_created_after_dns_eviction_has_no_name() {
    let mut t = table();
    feed(&mut t, [start(7600, "v.exe"), start(7601, "x.exe"), dns(7600, 1, "victim.example")]);
    for k in 0..79u32 {
        let results: String = (0..64u32).map(|j| format!("198.51.{}.{};", (k * 64 + j) / 250, (k * 64 + j) % 250 + 1)).collect();
        t.push(&dns_raw(7601, "flood.example", &results));
    }
    feed(&mut t, [dns(7600, 2, "after.example"), open(7600, 1), open(7600, 2)]);
    let rows = rows_of(&t, 7600);
    let name = |n: u32| rows.iter().find(|r| r.addr.to_string() == format!("192.0.2.{}", n + 1)).map(|r| r.name.clone());
    assert_eq!(name(2), Some(Some("after.example".to_string())), "긍정 전제: 밀어내기 뒤 답은 이름: {rows:?}");
    assert_eq!(name(1), Some(None), "밀려난 답의 줄은 이름 없음: {rows:?}");
}

// r3 P34: 루프백 답 → 줄 수·rev 그대로(루프백 줄은 원래 없음)
#[test]
fn r3_p34_loopback_answers_change_nothing() {
    let mut t = table();
    feed(&mut t, [start(7600, "a.exe"), open(7600, 1)]);
    let before = t.conns();
    assert_eq!(before.len(), 1, "긍정 전제: 줄 1개");
    feed(&mut t, [dns_raw(7600, "lo.example", "127.0.0.1;::1;::ffff:127.0.0.1;")]);
    let after = t.conns();
    assert_eq!(after.len(), 1, "줄 수 그대로");
    assert_eq!((after[0].rev, after[0].name.clone()), (before[0].rev, before[0].name.clone()), "rev·이름 그대로");
    assert_eq!(t.changed_since(before[0].rev, |_| true).len(), 0, "이어 받을 줄 0");
}
