// [NET-3h] 계정 출처 Windows 조회(일반 권한 — 이 시험을 돌리는 사용자 세션에서): 프로세스 목록·세션 표·서비스 표·시각,
// 그리고 실제 표를 판정 층(Tracker)에 넣으면 이 프로세스의 연결이 이 계정 몫이 되는지.
// 사례 docs/ai/net3d-cases.md K1·K3·K4·K5·U12·U16(실제 OS 판), NET-3d E806~E809. "없다" 단언 앞에 긍정 전제(O30).
use std::collections::BTreeMap;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use sumun::core::netconn::RawEvent;
use sumun::core::owner::{person_sid, system_start_name, Tracker};
use sumun::core::owner_win::{now, proc_snapshot, service_table, session_table};
use sumun::core::route::Owner;

// 1601-01-01부터 100ns
fn filetime_now() -> i64 {
    let d = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    (d.as_nanos() / 100) as i64 + 116_444_736_000_000_000
}

// 이 계정 SID(whoami — 판정 길과 다른 출처)
fn my_sid() -> String {
    let out = Command::new("whoami").args(["/user", "/fo", "csv", "/nh"]).output().expect("whoami");
    let s = String::from_utf8_lossy(&out.stdout).to_string();
    let sid = s.trim().rsplit(',').next().unwrap_or("").trim_matches('"').to_string();
    assert!(sid.starts_with("S-1-5-21-"), "전제: whoami가 사람 계정 SID를 줌: {sid:?}");
    sid
}

#[test]
fn h1_clock_is_filetime() {
    let a = filetime_now();
    let n = now();
    let b = filetime_now();
    assert!(n >= a - 50_000_000 && n <= b + 50_000_000, "now()는 1601부터 100ns 시스템 시각(±5초): {a} ≤ {n} ≤ {b}");
}

#[test]
fn h2_process_snapshot_has_me() {
    let list = proc_snapshot().expect("프로세스 목록");
    assert!(list.len() >= 20, "프로세스가 충분히 많음: {}", list.len());
    let me = std::process::id();
    let mine = list.iter().find(|p| p.pid == me).expect("목록에 이 프로세스");
    assert!(mine.session >= 1, "이 시험은 사용자 세션에서 돎: 세션 {}", mine.session);
    let t = now();
    assert!(mine.create > 0 && mine.create <= t, "생성 시각이 지금보다 앞: {} ≤ {t}", mine.create);
    assert!(list.iter().any(|p| p.session == 0), "세션 0 프로세스도 있음(서비스)");
    assert!(list.iter().filter(|p| p.pid != 0).all(|p| p.create > 0), "PID 0 말고는 생성 시각 있음");
}

#[test]
fn h3_session_table_has_my_sid() {
    let sid = my_sid();
    let list = proc_snapshot().expect("프로세스 목록");
    let me = list.iter().find(|p| p.pid == std::process::id()).expect("목록에 이 프로세스");
    let table = session_table();
    let s = table.iter().find(|f| f.id == me.session).expect("세션 표에 이 세션");
    let (got, u) = s.sid.clone().expect("이 세션의 사용자 SID");
    assert_eq!(person_sid(&got, u), Some(sid.clone()), "이 세션 사용자 = 이 계정(도메인\\이름으로 찾음 — U12)");
    assert!(s.logon > 0 && s.logon <= me.create, "로그온 시각이 이 프로세스보다 앞: {} ≤ {}", s.logon, me.create);
    assert!(table.iter().filter(|f| f.id == 0).all(|f| f.sid.is_none()), "세션 0에는 사용자 없음");
}

#[test]
fn h4_service_table() {
    let list = service_table();
    assert!(list.len() >= 10, "실행 중 서비스가 충분히 많음: {}", list.len());
    assert!(list.iter().all(|f| f.pid != 0), "PID 있는 것만");
    assert!(list.iter().any(|f| f.start.as_deref().is_some_and(|s| system_start_name(s, &f.name))), "시스템 계정 서비스가 있음");
    assert!(list.iter().all(|f| !f.name.is_empty()), "이름 있음");
}

#[test]
fn h5_real_tables_route_my_connection_to_me() {
    let sid = my_sid();
    let mut t = Tracker::new();
    let at = now();
    let procs = proc_snapshot().expect("프로세스 목록");
    t.snapshot(at, procs);
    t.sessions(now(), session_table());
    t.services(now(), service_table());
    let me = std::process::id().to_string();
    let data: BTreeMap<String, String> =
        [("PID", me.as_str()), ("size", "1"), ("daddr", "192.0.2.77"), ("dport", "9")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    let ev = RawEvent { provider: "Microsoft-Windows-Kernel-Network".to_string(), id: 10, header_pid: 4, data };
    let out = t.event(ev, now());
    assert_eq!(out.len(), 1, "이 프로세스의 연결은 판정됨");
    assert_eq!(out[0].1, Owner::Account(sid), "이 계정 몫");
}
