// [NET-6] 창에 보내는 연결 줄(docs/ai/net6-cases.md V3·V4·V5·V11·V20·V22·V24·V25, 결정 D-V1·D-V3·D-V5·D-V6)
// - ConnQuery: 모르는 칸·틀린 형 거부(V3·V4)
// - page(after): rev로 이어 받기, 한 번에 500줄·4MiB 이하, 끝까지 받으면 모든 줄(V5 — 긍정 전제)
// - 숫자 칸: 지운 줄·놓친·버린·계정 모름(V11 — 0이 아님, 긍정 전제: 없으면 0)
// - 칸 목록 고정(V22), sent·recv는 정확한 10진 글자(V24), 고정 표시와 같은 이름 구별(V20), 기록 멈춤(V25)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use sumun::core::net_client_win::Sink;
use sumun::core::net_link::{ConnPage, ConnQuery, NetLink, PAGE_BYTES, PAGE_ROWS};
use sumun::core::netconn::RawEvent;

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";

fn ev(provider: &str, id: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid: 4, data }
}
fn start(pid: u32, image: &str) -> RawEvent {
    ev(KP, 1, &[("ProcessID", pid.to_string()), ("ImageName", image.to_string())])
}
// TCP(IPv4): id 12 열림·10 보냄·11 받음. 줄은 (pid, 상대 주소 192.0.2.x 또는 198.51.100.x, 원본 포트)로 나뉜다
fn tcp(id: u32, pid: u32, n: u32, size: &str) -> RawEvent {
    let a = if n < 250 { [192, 0, 2, (n + 1) as u8] } else { [198, 51, 100, (1 + n % 250) as u8] };
    let addr = u32::from_le_bytes(a).to_string();
    let sport = 20000 + (n / 250) as u16;
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, id, &[("PID", pid.to_string()), ("size", size.into()), ("daddr", addr), ("dport", be(80)), ("sport", be(sport))])
}
fn open(pid: u32, n: u32) -> RawEvent {
    tcp(12, pid, n, "0")
}

fn link() -> (NetLink, Arc<AtomicBool>) {
    let p = Arc::new(AtomicBool::new(false));
    let q = p.clone();
    (NetLink::new(move || q.load(Ordering::SeqCst)), p)
}

// after부터 빈 몫이 올 때까지 이어 받는다(최대 1,000번)
fn drain(l: &NetLink, mut after: u64) -> Vec<ConnPage> {
    let mut pages = Vec::new();
    for _ in 0..1000 {
        let p = l.page(after);
        if p.rows.is_empty() {
            break;
        }
        after = p.rows.iter().map(|r| r.rev).max().unwrap_or(after);
        pages.push(p);
    }
    pages
}

// V3·V4: 정해진 칸 하나(after, u64)만 받는다
#[test]
fn v3_v4_query_accepts_only_after_u64() {
    assert_eq!(serde_json::from_str::<ConnQuery>(r#"{"after":7}"#).map(|q| q.after).ok(), Some(7), "긍정 전제: {{after:7}}");
    assert_eq!(serde_json::from_str::<ConnQuery>(r#"{"after":18446744073709551615}"#).map(|q| q.after).ok(), Some(u64::MAX), "긍정 전제: u64 최대");
    for bad in [
        r#"{"after":0,"raw":"{\"cmd\":\"stop\"}"}"#,
        r#"{"after":0,"provider":"x"}"#,
        r#"{"after":0,"pipe":"\\\\.\\pipe\\x"}"#,
        r#"{"after":"5"}"#,
        r#"{"after":-1}"#,
        r#"{"after":1.5}"#,
        r#"{"after":1e20}"#,
        r#"{"after":null}"#,
        r#"{"after":[]}"#,
        r#"{"after":{}}"#,
        r#"{}"#,
        r#"{"after":18446744073709551616}"#,
    ] {
        assert_eq!(serde_json::from_str::<ConnQuery>(bad).is_err(), true, "거부: {bad}");
    }
}

// V22·D-V3: 창에 보내는 칸은 정확히 이 목록, sent·recv는 글자(NET-15: 끝 시각 ended 더함 — 0이면 살아 있는 줄)
#[test]
fn v22_view_fields_are_fixed() {
    let (l, _) = link();
    l.event(start(9000, r"\Device\HarddiskVolume9\Test\curl.exe"));
    l.event(open(9000, 0));
    let p = l.page(0);
    assert_eq!(p.rows.len(), 1, "긍정 전제: 줄 1개");
    let v = serde_json::to_value(&p.rows[0]).unwrap_or_default();
    let mut keys: Vec<String> = v.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    keys.sort();
    assert_eq!(keys, ["ended", "id", "listed", "path", "peer", "pid", "prog", "proto", "recv", "relay", "rev", "sent", "started"], "칸 목록");
    assert_eq!(v["sent"].is_string() && v["recv"].is_string(), true, "sent·recv는 글자: {v}");
    assert_eq!((v["prog"].as_str(), v["peer"].as_str(), v["pid"].as_u64(), v["proto"].as_str()), (Some("curl.exe"), Some("192.0.2.1:80"), Some(9000), Some("TCP")), "값: {v}");
    let page = serde_json::to_value(&p).unwrap_or_default();
    let mut pk: Vec<String> = page.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    pk.sort();
    assert_eq!(pk, ["dropped", "evicted", "head", "lost", "paused", "progs", "rows", "unowned"], "몫의 칸 목록");
}

// V24: 포화된 크기와 2^53+1이 글자로 정확히
#[test]
fn v24_sizes_are_exact_decimal_text() {
    let (l, _) = link();
    l.event(open(9100, 0));
    l.event(tcp(10, 9100, 0, "18446744073709551615"));
    l.event(tcp(10, 9100, 0, "18446744073709551615"));
    l.event(open(9100, 1));
    l.event(tcp(11, 9100, 1, "9007199254740993"));
    let rows = l.page(0).rows;
    let get = |peer: &str| rows.iter().find(|r| r.peer == peer).map(|r| (r.sent.clone(), r.recv.clone()));
    assert_eq!(get("192.0.2.1:80"), Some(("18446744073709551615".to_string(), "0".to_string())), "포화: {rows:?}");
    assert_eq!(get("192.0.2.2:80"), Some(("0".to_string(), "9007199254740993".to_string())), "2^53+1: {rows:?}");
}

// D-V1: 바뀐 줄만 다시 온다 — 크기가 바뀌면 새 rev, 바뀐 게 없으면 빈 몫
#[test]
fn dv1_rev_brings_changed_rows_only() {
    let (l, _) = link();
    l.event(open(9200, 0));
    l.event(open(9200, 1));
    let p = l.page(0);
    assert_eq!(p.rows.len(), 2, "긍정 전제: 줄 2개");
    let top = p.rows.iter().map(|r| r.rev).max().unwrap_or(0);
    assert_eq!(l.page(top).rows.len(), 0, "바뀐 것 없으면 빈 몫");
    l.event(tcp(10, 9200, 0, "100"));
    let q = l.page(top);
    assert_eq!(q.rows.iter().map(|r| (r.peer.clone(), r.sent.clone())).collect::<Vec<_>>(), [("192.0.2.1:80".to_string(), "100".to_string())], "크기가 바뀐 줄만");
    assert_eq!(q.rows[0].rev > top, true, "새 rev");
}

// V5: 긴 이름 1,200줄 — 한 몫은 500줄·4MiB 이하, 이어 받으면 모든 줄이 한 번씩
#[test]
fn v5_pages_are_capped_and_drain_gets_every_row() {
    let (l, _) = link();
    let rlo = '\u{202E}'.to_string().repeat(1000);
    let long = format!(r"\Device\HarddiskVolume9\Test\{rlo}.exe");
    for i in 0..1200u32 {
        let pid = 10_000 + i;
        l.event(start(pid, &long));
        l.event(open(pid, i));
    }
    let pages = drain(&l, 0);
    for p in &pages {
        assert_eq!(p.rows.len() <= PAGE_ROWS, true, "몫마다 {PAGE_ROWS}줄 이하: {}", p.rows.len());
        let n = serde_json::to_string(p).map(|s| s.len()).unwrap_or(usize::MAX);
        assert_eq!(n <= PAGE_BYTES, true, "몫마다 {PAGE_BYTES}바이트 이하(JSON): {n}");
    }
    let ids: Vec<u64> = pages.iter().flat_map(|p| p.rows.iter().map(|r| r.id)).collect();
    let set: HashSet<u64> = ids.iter().copied().collect();
    assert_eq!((ids.len(), set.len()), (1200, 1200), "모든 줄이 한 번씩(긍정 전제)");
    assert_eq!(pages.len() >= 3, true, "500줄 상한으로 여러 몫: {}", pages.len());
}

// V11·D-V5·D-V6: 숫자 칸이 0으로 보이지 않음 — 긍정 전제: 아무 일 없으면 모두 0
#[test]
fn v11_counts_are_numbers_not_zero() {
    let (l, _) = link();
    l.event(open(9300, 0));
    let z = l.page(0);
    assert_eq!((z.evicted, z.lost, z.dropped, z.unowned), (0, 0, 0, 0), "긍정 전제: 폭주 없으면 0");
    for i in 1..=10_050u32 {
        l.event(open(9300, i));
    }
    for _ in 0..5 {
        l.event(ev(KN, 12, &[("PID", "x".into())]));
    }
    Sink::status(&l, 7, 3);
    let p = l.page(0);
    assert_eq!((p.evicted, p.lost, p.dropped, p.unowned), (51, 7, 5, 3), "지운 줄·놓친·버린(형이 틀린 이벤트)·계정 모름");
    let ids: Vec<u64> = drain(&l, 0).iter().flat_map(|p| p.rows.iter().map(|r| r.id)).collect();
    assert_eq!((ids.iter().min().copied(), ids.len()), (Some(52), 10_000), "지운 줄은 id 1~51(오래된 것부터)");
}

// V20: 이름이 System인 실행 파일(경로 있음)과 시작 기록 없는 PID 4(경로 없음)는 path로 구별된다
#[test]
fn v20_fixed_labels_are_distinguishable_by_path() {
    let (l, _) = link();
    l.event(start(9400, r"\Device\HarddiskVolume9\Temp\System"));
    l.event(open(9400, 0));
    l.event(open(4, 1));
    l.event(open(9401, 2));
    let rows = l.page(0).rows;
    let by = |pid: u32| rows.iter().find(|r| r.pid == pid).map(|r| (r.prog.clone(), r.path.clone()));
    assert_eq!(by(9400), Some(("System".to_string(), r"\Device\HarddiskVolume9\Temp\System".to_string())), "경로 있는 System: {rows:?}");
    assert_eq!(by(4), Some(("System".to_string(), String::new())), "진짜 System(시작 기록 없음): {rows:?}");
    assert_eq!(by(9401), Some(("(pid 9401)".to_string(), String::new())), "시작 기록 없는 PID: {rows:?}");
}

// V25·N37: 멈춘 동안 새 줄 0·기존 줄 크기 그대로, 멈춘 동안 시작한 프로그램은 재개 뒤 이름 있게. paused 칸
#[test]
fn v25_pause_keeps_rows_and_names() {
    let (l, paused) = link();
    l.event(open(9500, 0));
    let p0 = l.page(0);
    assert_eq!((p0.rows.len(), p0.paused), (1, false), "긍정 전제: 줄 1개, 멈춤 아님");
    let top = p0.rows[0].rev;
    paused.store(true, Ordering::SeqCst);
    l.event(open(9500, 1));
    l.event(tcp(10, 9500, 0, "50"));
    l.event(start(9600, r"\Device\HarddiskVolume9\Test\p.exe"));
    let p1 = l.page(0);
    assert_eq!(p1.paused, true, "멈춤 칸");
    assert_eq!(p1.rows.iter().map(|r| (r.peer.clone(), r.sent.clone())).collect::<Vec<_>>(), [("192.0.2.1:80".to_string(), "0".to_string())], "새 줄 0·크기 그대로");
    assert_eq!(l.page(top).rows.len(), 0, "멈춘 동안 바뀐 줄 0");
    paused.store(false, Ordering::SeqCst);
    l.event(open(9600, 2));
    let p2 = l.page(top);
    assert_eq!(p2.rows.iter().map(|r| r.prog.clone()).collect::<Vec<_>>(), ["p.exe".to_string()], "재개 뒤 p.exe 이름 있게");
    assert_eq!(p2.paused, false, "재개 뒤 멈춤 칸");
}

// 머리 문구: 상태를 받기 전엔 시작 문구, 받으면 고정 문구(V23)
#[test]
fn v23_head_is_fixed_text() {
    let (l, _) = link();
    assert_eq!(l.page(0).head, "수집기 확인 중", "시작 문구");
    Sink::state(&l, sumun::core::net_client::NetState::Connected);
    assert_eq!(l.page(0).head, "연결됨", "연결됨");
}
