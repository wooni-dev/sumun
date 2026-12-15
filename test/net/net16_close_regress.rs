// [NET-16] 회귀(구현 전에도 통과 — O9, red 대상 밖): 13·29가 수집기에서 오기 시작해도 지켜야 할 기존 동작
// docs/ai/net16-cases.md C5(판정 대기 묶음 순서)·C11·C12·C15(앱 NET-15 처리). "없다" 단언 앞에 긍정 전제(O30).
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;
use sumun::core::netconn::{ConnRow, Limits, Proto, RawEvent, Table};
use sumun::core::owner::{SessionFact, Tracker};
use sumun::core::route::Owner;

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const B: &str = "S-1-5-21-1000000001-1000000002-1000000003-1002";
const C: &str = "S-1-5-21-1000000001-1000000002-1000000003-1003";

fn ev(provider: &str, id: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid: 4, data }
}
fn be(p: u16) -> String {
    p.swap_bytes().to_string()
}
fn a4(n: u8) -> String {
    u32::from_le_bytes([192, 0, 2, n]).to_string()
}
/// KN 이벤트(id, PID, 상대 192.0.2.n:443, sport, size — None이면 size 칸 없음)
fn kn(id: u32, pid: u32, n: u8, sport: u16, size: Option<&str>) -> RawEvent {
    let mut kv = vec![("PID", pid.to_string()), ("daddr", a4(n)), ("dport", be(443)), ("sport", be(sport))];
    if let Some(s) = size {
        kv.push(("size", s.to_string()));
    }
    ev(KN, id, &kv)
}
fn start(pid: u32, session: Option<&str>) -> RawEvent {
    let mut kv = vec![("ProcessID", pid.to_string()), ("ImageName", r"\Device\HarddiskVolume9\Test\x.exe".to_string()), ("ParentProcessID", "4".to_string())];
    if let Some(s) = session {
        kv.push(("SessionID", s.to_string()));
    }
    ev(KP, 1, &kv)
}
fn stop(pid: u32) -> RawEvent {
    ev(KP, 2, &[("ProcessID", pid.to_string()), ("ImageName", String::new())])
}
fn sess(id: u32, logon: i64, sid: &str) -> SessionFact {
    SessionFact { id, logon, sid: Some((sid.to_string(), 1)) }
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

// q1 C5: 판정 대기 중 묶인 12·13은 판정 뒤 같은 주인에게 차례대로
#[test]
fn q1_c5_pending_open_and_close_go_to_same_owner_in_order() {
    let mut t = Tracker::new();
    t.sessions(10, vec![sess(3, 1, B)]);
    assert_eq!(t.event(start(702, Some("3")), 27).is_empty(), true, "긍정 전제: 표(10)가 생성(27)보다 오래 — 판정 대기");
    assert_eq!(t.event(kn(12, 702, 66, 50001, Some("0")), 28).is_empty(), true, "대기 중 12 묶음");
    assert_eq!(t.event(kn(13, 702, 66, 50001, Some("0")), 29).is_empty(), true, "대기 중 13 묶음");
    let out = t.sessions(30, vec![sess(3, 25, C)]);
    let got: Vec<(u32, Owner)> = out.into_iter().map(|(e, o)| (e.id, o)).collect();
    let c = Owner::Account(C.to_string());
    assert_eq!(got, vec![(1, c.clone()), (12, c.clone()), (13, c)], "시작·12·13 모두 C, 차례 그대로");
}

// q2 C11: 13은 그 PID·그 열쇠의 TCP 줄만 끝냄 — 같은 주소·포트·sport의 다른 PID 줄, UDP 줄은 그대로
#[test]
fn q2_c11_close_ends_only_its_pid_tcp_row() {
    let mut t = table();
    at(&mut t, 1_000, [start(100, None), start(200, None), kn(12, 100, 10, 50001, Some("0")), kn(12, 200, 10, 50001, Some("0"))]);
    at(&mut t, 2_000, [kn(13, 100, 10, 50001, Some("0"))]);
    assert_eq!(rows_of(&t, 100).iter().map(|r| r.ended).collect::<Vec<_>>(), [2_000], "긍정 전제: X 줄 끝");
    assert_eq!(rows_of(&t, 200).iter().map(|r| r.ended).collect::<Vec<_>>(), [0], "Y 줄(같은 열쇠 다른 PID) 살아 있음");
    at(&mut t, 3_000, [kn(42, 300, 20, 40000, Some("5")), kn(13, 300, 20, 40000, Some("0"))]);
    let u = rows_of(&t, 300);
    assert_eq!(u.iter().map(|r| (r.proto, r.ended)).collect::<Vec<_>>(), [(Proto::Udp, 0)], "UDP 뒤 13 → UDP 줄 살아 있음: {u:?}");
}

// q3 C12: 13 두 번 → 끝 시각·rev 두 번째에 그대로, 프로그램 끝으로 끝난 줄의 13 → 그대로
#[test]
fn q3_c12_duplicate_close_and_close_after_end() {
    let mut t = table();
    at(&mut t, 1_000, [start(100, None), kn(12, 100, 10, 50001, Some("0"))]);
    at(&mut t, 2_000, [kn(13, 100, 10, 50001, Some("0"))]);
    let r1 = rows_of(&t, 100)[0].clone();
    assert_eq!(r1.ended, 2_000, "긍정 전제: 첫 13이 끝냄");
    at(&mut t, 3_000, [kn(13, 100, 10, 50001, Some("0"))]);
    let r2 = rows_of(&t, 100);
    assert_eq!(r2.iter().map(|r| (r.ended, r.rev)).collect::<Vec<_>>(), [(r1.ended, r1.rev)], "두 번째 13 → 그대로, 줄 수 1");
    at(&mut t, 4_000, [start(101, None), kn(12, 101, 11, 50002, Some("0")), stop(101)]);
    let e1 = rows_of(&t, 101)[0].clone();
    assert_eq!(e1.ended, 4_000, "긍정 전제: 프로그램 끝으로 끝남");
    at(&mut t, 5_000, [kn(13, 101, 11, 50002, Some("0"))]);
    assert_eq!(rows_of(&t, 101).iter().map(|r| (r.ended, r.rev)).collect::<Vec<_>>(), [(e1.ended, e1.rev)], "끝난 줄의 13 → 그대로");
}

// q4 C15: size 칸 없는 13 → 끝내지 않고 버림 +1, size "0"이면 끝냄
#[test]
fn q4_c15_close_without_size_is_dropped() {
    let mut t = table();
    at(&mut t, 1_000, [start(100, None), kn(12, 100, 10, 50001, Some("0"))]);
    let d0 = t.dropped();
    at(&mut t, 2_000, [kn(13, 100, 10, 50001, None)]);
    assert_eq!((rows_of(&t, 100)[0].ended, t.dropped()), (0, d0 + 1), "size 없는 13 → 살아 있음·버림 +1");
    at(&mut t, 3_000, [kn(13, 100, 10, 50001, Some("0"))]);
    assert_eq!(rows_of(&t, 100)[0].ended, 3_000, "긍정 전제: size 0인 13은 끝냄");
}
