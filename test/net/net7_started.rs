// [NET-7] 연결 줄 시작 시각(NET 보고서 결정 1 — 검토 F1, progress.md "[NET-7] 계획" D-W1~D-W4)
// - s1: Table::push_at이 줄을 처음 만들 때의 시각을 적고, 뒤 크기 이벤트(다른 시각)로 바뀌지 않음(D-W4)
// - (s2는 stub에서도 통과해 회귀 파일 net7_regression.rs로 — O9·O15)
// - s3: NetLink(앱 보관 층)가 받은 이벤트로 만든 줄의 started는 이벤트 전후 PC 시계(유닉스 밀리초) 사이(D-W1 (가))
// - s4: 창에 보내는 줄 JSON의 started는 숫자(D-W2)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use sumun::core::net_client_win::Sink;
use sumun::core::net_link::NetLink;
use sumun::core::netconn::{Limits, RawEvent, Table};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";

fn ev(provider: &str, id: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid: 4, data }
}
fn start(pid: u32, image: &str) -> RawEvent {
    ev(KP, 1, &[("ProcessID", pid.to_string()), ("ImageName", image.to_string())])
}
// TCP(IPv4) 192.0.2.(n+1):80 — id 12 열림·10 보냄·11 받음
fn tcp(id: u32, pid: u32, n: u8, size: u64) -> RawEvent {
    let addr = u32::from_le_bytes([192, 0, 2, n + 1]).to_string();
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, id, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", addr), ("dport", be(80)), ("sport", be(50000))])
}
fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[test]
fn s1_push_at_stamps_the_row_once_when_it_is_made() {
    let mut t = Table::new(Limits::default());
    t.push_at(&start(7000, r"\Device\HarddiskVolume9\Test\curl.exe"), 1_000);
    t.push_at(&tcp(12, 7000, 0, 0), 1_700_000_000_123);
    t.push_at(&tcp(10, 7000, 0, 86), 1_700_000_009_999);
    t.push_at(&tcp(11, 7000, 0, 935), 1_700_000_019_999);
    t.push_at(&tcp(10, 7000, 1, 5), 1_700_000_030_000);
    let rows = t.conns();
    assert_eq!(rows.len(), 2, "긍정 전제: 줄 2개");
    let first = rows.iter().find(|r| r.sent == 86 && r.recv == 935).map(|r| r.started);
    assert_eq!(first, Some(1_700_000_000_123), "첫 줄 = 열림 이벤트 시각(크기 이벤트 뒤에도 그대로): {rows:?}");
    let second = rows.iter().find(|r| r.sent == 5).map(|r| r.started);
    assert_eq!(second, Some(1_700_000_030_000), "보냄 이벤트로 처음 생긴 줄 = 그 시각: {rows:?}");
}

#[test]
fn s3_link_stamps_with_the_pc_clock() {
    let l = NetLink::new(|| false);
    l.event(start(7200, r"\Device\HarddiskVolume9\Test\curl.exe"));
    let before = now_ms();
    l.event(tcp(12, 7200, 0, 0));
    let after = now_ms();
    std::thread::sleep(std::time::Duration::from_millis(30));
    l.event(tcp(10, 7200, 0, 77));
    let rows = l.page(0).rows;
    assert_eq!(rows.len(), 1, "긍정 전제: 줄 1개");
    assert_eq!(rows[0].sent, "77", "긍정 전제: 크기 반영");
    let s = rows[0].started;
    assert_eq!(before <= s && s <= after, true, "started {s}는 열림 전후 시계 [{before}, {after}] 안(뒤 크기 이벤트로 안 바뀜)");
}

#[test]
fn s4_view_started_is_a_json_number() {
    let l = NetLink::new(|| false);
    l.event(tcp(12, 7300, 0, 0));
    let p = l.page(0);
    assert_eq!(p.rows.len(), 1, "긍정 전제: 줄 1개");
    let v = serde_json::to_value(&p.rows[0]).unwrap_or_default();
    assert_eq!(v["started"].is_u64(), true, "started는 숫자: {v}");
    assert_eq!(v["started"].as_u64().unwrap_or(0) > 1_600_000_000_000, true, "started는 유닉스 밀리초(2020년 뒤): {v}");
}
