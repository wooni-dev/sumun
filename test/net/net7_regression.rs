// [NET-7] 회귀(red 대상 아님 — O9·O15): 시각 없이 넣은 줄의 started는 0(D-W2). stub(늘 0)에서도 통과한다.
use std::collections::BTreeMap;

use sumun::core::netconn::{Limits, RawEvent, Table};

fn tcp(id: u32, pid: u32, size: u64) -> RawEvent {
    let be = |p: u16| p.swap_bytes().to_string();
    let kv = [("PID", pid.to_string()), ("size", size.to_string()), ("daddr", u32::from_le_bytes([192, 0, 2, 1]).to_string()), ("dport", be(80)), ("sport", be(50000))];
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: "Microsoft-Windows-Kernel-Network".into(), id, header_pid: 4, data }
}

#[test]
fn s2_push_without_time_is_zero() {
    let mut t = Table::new(Limits::default());
    t.push(&tcp(12, 7100, 0));
    t.push(&tcp(10, 7100, 1));
    let rows = t.conns();
    assert_eq!(rows.len(), 1, "긍정 전제: 줄 1개");
    assert_eq!(rows[0].started, 0, "시각 모름 = 0: {rows:?}");
}
