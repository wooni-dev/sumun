// [NET-3g] 계정 출처 판정 층(OS 안 부름): 프로세스 → 세션 → 세션 사용자 SID, 세션 0 → 서비스 시작 계정.
// 사례 docs/ai/net3d-cases.md U1·U2·U4~U7·U9~U12·U14~U18·U20·U22~U24(판정 입력), net3b-cases B2·B4·B5, net-cases N3.
// 결정 D-U1·D-U2·D-U3·D-U4·D-U5·D-U7·D-U8·D-U9·D-U10(추천대로 — NET-3d 계획). "없다" 단언 앞에 긍정 전제(O30).
// 판정은 A·B가 받은 바이트 대신 Tracker가 돌려준 (이벤트, 주인) 목록 — 주인 → 클라이언트 전달은 net3b_route.rs가 덮음.
// 시각은 ETW 머리와 같은 100ns 단위 숫자(SEC = 1초).
use std::collections::BTreeMap;
use sumun::core::netconn::RawEvent;
use sumun::core::owner::{
    account_query, parse_session, person_sid, system_start_name, ProcFact, ServiceFact, SessionFact, Tracker, PENDING_PER_PID, PENDING_TOTAL,
    PENDING_WAIT, SERVICE_GRACE,
};
use sumun::core::route::{keep_fields, Owner, MAX_PIDS};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const DNS: &str = "Microsoft-Windows-DNS-Client";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const A: &str = "S-1-5-21-1000000001-1000000002-1000000003-1001";
const B: &str = "S-1-5-21-1000000001-1000000002-1000000003-1002";
const C: &str = "S-1-5-21-1000000001-1000000002-1000000003-1003";
const SEC: i64 = 10_000_000;

fn ev(provider: &str, id: u32, header_pid: u32, pairs: &[(&str, &str)]) -> RawEvent {
    let data: BTreeMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    RawEvent { provider: provider.to_string(), id, header_pid, data }
}
fn net(pid: u32) -> RawEvent {
    let p = pid.to_string();
    ev(KN, 10, 4, &[("PID", &p), ("size", "1"), ("daddr", "192.0.2.77"), ("dport", "9")])
}
fn dns(pid: u32) -> RawEvent {
    ev(DNS, 3008, pid, &[("QueryName", "b-mark.invalid"), ("QueryResults", "192.0.2.77;")])
}
/// 시작 이벤트(session None = SessionID 칸 없음)
fn start(pid: u32, session: Option<&str>) -> RawEvent {
    let p = pid.to_string();
    let mut v = vec![("ProcessID", p.as_str()), ("ImageName", r"\Device\HarddiskVolume9\Users\b\x.exe"), ("ParentProcessID", "4")];
    if let Some(s) = session {
        v.push(("SessionID", s));
    }
    ev(KP, 1, 4, &v)
}
fn end(pid: u32) -> RawEvent {
    let p = pid.to_string();
    ev(KP, 2, 4, &[("ProcessID", &p)])
}
fn acct(s: &str) -> Owner {
    Owner::Account(s.to_string())
}
fn sess(id: u32, logon: i64, sid: Option<&str>) -> SessionFact {
    SessionFact { id, logon, sid: sid.map(|s| (s.to_string(), 1)) }
}
fn svc(pid: u32, name: &str, kind: u32, start: Option<&str>) -> ServiceFact {
    ServiceFact { pid, name: name.to_string(), kind, start: start.map(|s| s.to_string()) }
}
/// 돌려준 목록 → (공급자 끝 글자, Id, 이벤트 PID, 주인)
fn view(out: &[(RawEvent, Owner)]) -> Vec<(u32, String, Owner)> {
    out.iter()
        .map(|(e, o)| {
            let pid = e.data.get("PID").or_else(|| e.data.get("ProcessID")).cloned().unwrap_or_else(|| e.header_pid.to_string());
            (e.id, pid, o.clone())
        })
        .collect()
}
fn one(out: Vec<(RawEvent, Owner)>) -> Option<Owner> {
    assert!(out.len() <= 1, "이벤트 하나에 주인 하나 이하: {:?}", view(&out));
    out.into_iter().next().map(|(_, o)| o)
}

#[test]
fn g1_judgement_functions() {
    // D-U7·U16: 대소문자 무시 정확 일치만 시스템
    for (s, n) in [
        ("LocalSystem", "Dnscache"),
        ("localSystem", "Dnscache"),
        (r"NT AUTHORITY\SYSTEM", "x"),
        (r"NT AUTHORITY\LocalService", "x"),
        (r"NT Authority\LocalService", "x"),
        (r"NT AUTHORITY\LOCAL SERVICE", "x"),
        ("LocalService", "x"),
        (r"NT AUTHORITY\NetworkService", "x"),
        (r"NT Authority\NetworkService", "x"),
        (r"NT AUTHORITY\NETWORK SERVICE", "x"),
        ("NetworkService", "x"),
        (r"NT SERVICE\MSSQL$X", "MSSQL$X"),
        (r"nt service\wsearch", "WSearch"),
    ] {
        assert!(system_start_name(s, n), "시스템이어야 함: {s:?} ({n})");
    }
    for (s, n) in [
        ("", "OneSyncSvc_3a2b1"),
        (" LocalSystem", "x"),
        ("LocalSystem ", "x"),
        ("LocalSystemX", "x"),
        (r"NT AUTHORITY\LocalService2", "x"),
        (r"NT SERVICEX\a", "a"),
        (r"NT SERVICE\other", "mine"),
        (r"NT SERVICE\", ""),
        (r".\B", "Db"),
        (r"PC\B", "Db"),
        (r"CORP\gmsa$", "Db"),
        ("b@corp.example", "Db"),
        ("System", "x"),
    ] {
        assert!(!system_start_name(s, n), "시스템 아님: {s:?} ({n})");
    }
    // D-U5·U12: 도메인\이름 꼴만
    assert_eq!(account_query("PC", "user"), Some(r"PC\user".to_string()));
    assert_eq!(account_query("CORP", "john"), Some(r"CORP\john".to_string()));
    for (d, u) in [("", "user"), ("PC", ""), ("", ""), ("PC", "user "), ("PC", " user"), ("PC", "us\ter"), ("PC", r"a\b"), ("PC", "a@b"), ("PC", "a/b"), ("P C ", "u"), ("P\u{0}C", "u")] {
        assert_eq!(account_query(d, u), None, "조회하지 않음: {d:?} {u:?}");
    }
    // U12 ⓔ: 사용자 종류이면서 S-1-5-21-a-b-c-RID 꼴만
    assert_eq!(person_sid(A, 1), Some(A.to_string()));
    for (s, u) in [(A, 3), (A, 2), ("S-1-5-90-0-1", 1), ("S-1-5-32", 3), ("S-1-5-21-1-2-3", 1), ("S-1-5-21-1-2-3-4-5", 1), ("S-1-5-21-1-2-x-4", 1), ("S-1-5-18", 1), ("S-1-5-21--2-3-4", 1), ("", 1)] {
        assert_eq!(person_sid(s, u), None, "사람 계정 아님: {s:?} 종류 {u}");
    }
    // U7: 세션 번호
    assert_eq!(parse_session(Some("0")), Some(0));
    assert_eq!(parse_session(Some("2")), Some(2));
    for v in [None, Some(""), Some("abc"), Some("-1"), Some("4294967295"), Some("4294967296"), Some(" 2"), Some("2 "), Some("+2"), Some("0x2")] {
        assert_eq!(parse_session(v), None, "세션 번호 아님: {v:?}");
    }
}

#[test]
fn g2_session_owner_and_start_line() {
    // U1·U2·D-U10·B4: 세션 번호의 사용자 몫. U9: 시작 줄 자신도 그 주인에게
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, Some(A)), sess(3, 0, Some(B))]);
    assert_eq!(one(t.event(start(500, Some("2")), 50)), Some(acct(A)), "A 세션 시작 줄은 A");
    assert_eq!(one(t.event(net(500), 60)), Some(acct(A)));
    assert_eq!(one(t.event(start(600, Some("3")), 70)), Some(acct(B)), "B 세션 시작 줄은 B");
    assert_eq!(one(t.event(net(600), 80)), Some(acct(B)));
    assert_eq!(one(t.event(dns(600), 81)), Some(acct(B)), "DNS는 머리 PID(B 프로그램)");
    assert_eq!(t.unknown(), 0, "모두 판정됨");
}

#[test]
fn g3_session_reuse_and_stale_table() {
    // U10·D-U4: 조회 시각 ≥ 생성 시각, 로그온 시각 ≤ 생성 시각
    let mut t = Tracker::new();
    t.sessions(10, vec![sess(3, 1, Some(B))]);
    assert_eq!(one(t.event(start(700, Some("3")), 5)), Some(acct(B)), "긍정 전제: 로그오프 전 B");
    assert_eq!(one(t.event(net(700), 6)), Some(acct(B)));
    // B 로그오프 → 세션 3을 C가 다시 씀(로그온 25). 표가 생성보다 오래면 기다림
    assert!(t.event(start(701, Some("3")), 22).is_empty(), "표(10)가 생성(22)보다 오래 — 판정 대기");
    assert!(t.event(start(702, Some("3")), 27).is_empty(), "표(10)가 생성(27)보다 오래 — 판정 대기");
    assert!(t.event(net(702), 28).is_empty(), "대기 중 연결도 묶어 둠");
    assert!(t.wants(28).sessions, "세션 표 요청");
    let before = t.unknown();
    let out = view(&t.sessions(30, vec![sess(3, 25, Some(C))]));
    assert!(out.contains(&(1, "702".to_string(), acct(C))), "702(생성 27 ≥ 로그온 25)는 C: {out:?}");
    assert!(out.contains(&(10, "702".to_string(), acct(C))), "묶어 둔 연결도 C: {out:?}");
    assert!(!out.iter().any(|(_, p, _)| p == "701"), "701(생성 22 < 로그온 25)은 누구에게도 안 감: {out:?}");
    assert!(!out.iter().any(|(_, _, o)| *o == acct(B)), "B에게 0: {out:?}");
    assert!(t.unknown() > before, "701은 모름으로 셈");
    assert_eq!(one(t.event(net(702), 31)), Some(acct(C)));
    assert_eq!(one(t.event(net(700), 32)), Some(acct(B)), "B의 옛 프로세스 자신의 늦은 줄은 B");
}

#[test]
fn g4_no_user_is_not_remembered() {
    // U11: 사용자 없는 세션이 나중에 사용자를 얻음
    let mut t = Tracker::new();
    t.sessions(10, vec![sess(5, 1, None)]);
    assert!(t.event(start(800, Some("5")), 5).is_empty(), "사용자 없는 세션의 LogonUI — 모름");
    assert!(t.event(net(800), 6).is_empty());
    assert!(t.unknown() >= 2);
    t.sessions(30, vec![sess(5, 20, Some(B))]);
    assert_eq!(one(t.event(start(801, Some("5")), 25)), Some(acct(B)), "B 로그인 뒤 새 프로세스는 B");
    assert_eq!(one(t.event(net(801), 26)), Some(acct(B)));
    assert!(t.event(net(800), 27).is_empty(), "옛 LogonUI는 여전히 모름(B로 올리지 않음)");
}

#[test]
fn g5_session_sid_must_be_person() {
    // U12 ⓐⓒⓔ: 종류·꼴이 사람 계정이 아니면 모름
    let mut t = Tracker::new();
    let bad = |id: u32, sid: &str, u: u32| SessionFact { id, logon: 0, sid: Some((sid.to_string(), u)) };
    t.sessions(100, vec![bad(2, "S-1-5-21-1-2-3", 3), bad(3, "S-1-5-90-0-1", 1), bad(4, A, 3), bad(5, "S-1-5-32", 3), bad(6, A, 1)]);
    for s in ["2", "3", "4", "5"] {
        let pid = 900 + s.parse::<u32>().unwrap();
        assert!(t.event(start(pid, Some(s)), 50).is_empty(), "세션 {s} — 모름");
        assert!(t.event(net(pid), 51).is_empty(), "세션 {s} 연결 — 모름");
    }
    assert_eq!(one(t.event(start(906, Some("6")), 50)), Some(acct(A)), "긍정 전제: 종류 1·S-1-5-21 꼴");
}

#[test]
fn g6_session0_services() {
    // U14·U16·U17·U20·D-U7·D-U9
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, Some(B))]);
    t.services(
        100,
        vec![
            svc(1000, "Dnscache", 0x20, Some(r"NT AUTHORITY\NetworkService")),
            svc(1001, "OneSyncSvc_3a2b1", 0xF0, Some("")),
            svc(1002, "Shared", 0x20, Some("LocalSystem")),
            svc(1002, "CDPUserSvc_3a2b1", 0xE0, Some("")),
            svc(1003, "Db", 0x10, Some(r".\B")),
            svc(1004, "Denied", 0x10, None),
            svc(1005, "OneSyncSvc", 0x60, Some("LocalSystem")),
            svc(1006, "UserTmpl", 0x50, Some("LocalSystem")),
        ],
    );
    assert_eq!(one(t.event(start(1000, Some("0")), 50)), Some(Owner::System), "시스템 서비스 시작 줄");
    assert_eq!(one(t.event(net(1000), 51)), Some(Owner::System), "긍정 전제: 시스템 줄");
    for pid in [1001, 1002, 1003, 1004, 1005, 1006] {
        assert!(t.event(start(pid, Some("0")), 50).is_empty(), "세션 0 PID {pid} — 시스템 아님");
        assert!(t.event(net(pid), 52).is_empty(), "세션 0 PID {pid} 연결 — 아무에게도 0");
    }
    // 사용자 서비스 인스턴스가 B 세션에서 돌면 세션 길로 B
    assert_eq!(one(t.event(start(1001, Some("2")), 60)), Some(acct(B)), "B 세션의 사용자 서비스는 B");
    assert_eq!(one(t.event(net(1001), 61)), Some(acct(B)));
    // 서비스 아닌 세션 0 프로세스(부모가 서비스여도) — 표 + 1초까지 기다린 뒤 모름
    assert!(t.event(start(1100, Some("0")), 70).is_empty());
    assert!(t.event(net(1100), 71).is_empty());
    let late = view(&t.services(70 + SERVICE_GRACE + 1, vec![svc(1000, "Dnscache", 0x20, Some(r"NT AUTHORITY\NetworkService"))]));
    assert!(!late.iter().any(|(_, p, _)| p == "1100"), "서비스 아닌 세션 0은 끝까지 모름: {late:?}");
}

#[test]
fn g7_late_service_and_stale_list() {
    // U18: 수집 뒤 시작한 서비스는 1초 안 새 표로 시스템. U15: 낡은 표로 재사용 PID를 시스템으로 보지 않음
    let mut t = Tracker::new();
    t.services(10, vec![svc(1200, "X", 0x10, Some("LocalSystem"))]);
    t.snapshot(12, vec![ProcFact { pid: 1201, session: 0, create: 5 }]);
    // 1201은 표에 없으므로 모름. 긍정 전제 대신 1200을 목록으로 배움
    t.snapshot(13, vec![ProcFact { pid: 1200, session: 0, create: 5 }]);
    assert_eq!(one(t.event(net(1200), 14)), Some(Owner::System), "긍정 전제: 도는 서비스는 시스템 줄");
    assert_eq!(one(t.event(end(1200), 15)), Some(Owner::System));
    assert!(t.event(start(1200, Some("0")), 20).is_empty(), "재사용 PID — 표(10)가 생성(20)보다 오래 — 대기");
    assert!(t.event(net(1200), 21).is_empty(), "낡은 표로 시스템이 되지 않음");
    let mid = view(&t.services(30, vec![]));
    assert!(!mid.iter().any(|(_, _, o)| *o == Owner::System), "새 표에 없음 — 시스템 아님: {mid:?}");
    let end_out = view(&t.services(20 + SERVICE_GRACE + 1, vec![]));
    assert!(!end_out.iter().any(|(_, _, o)| *o == Owner::System), "1초 뒤에도 없음 — 모름: {end_out:?}");
    // 트리거 서비스: 시작 때 표에 없다가 200ms 뒤 표에 나타남
    assert!(t.event(start(1300, Some("0")), 100).is_empty());
    assert!(t.event(net(1300), 101).is_empty());
    let got = view(&t.services(100 + SEC / 5, vec![svc(1300, "Y", 0x20, Some(r"NT AUTHORITY\LocalService"))]));
    assert!(got.contains(&(10, "1300".to_string(), Owner::System)), "새 표로 시스템 줄: {got:?}");
}

#[test]
fn g8_snapshot_does_not_override_events() {
    // U4·D-U2·B5
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, Some(A)), sess(3, 0, Some(B))]);
    assert_eq!(one(t.event(start(1400, Some("2")), 50)), Some(acct(A)));
    let out = view(&t.snapshot(40, vec![ProcFact { pid: 1400, session: 3, create: 10 }, ProcFact { pid: 1401, session: 2, create: 5 }]));
    assert!(!out.iter().any(|(_, _, o)| *o == acct(B)), "목록이 이벤트로 배운 것을 덮지 않음: {out:?}");
    assert_eq!(one(t.event(net(1400), 60)), Some(acct(A)), "1400은 A 그대로");
    assert_eq!(one(t.event(net(1401), 60)), Some(acct(A)), "긍정 전제: 앱 붙기 전부터 돌던 A 프로그램(B5)");
    assert!(!t.wants(61).snapshot, "목록을 받은 뒤에는 다시 요청하지 않음");
}

#[test]
fn g9_lost_events_forget() {
    // U5·D-U3
    let mut t = Tracker::new();
    assert!(t.wants(0).snapshot, "처음에는 목록 요청");
    t.sessions(100, vec![sess(2, 0, Some(A)), sess(3, 0, Some(B))]);
    t.snapshot(10, vec![ProcFact { pid: 1500, session: 3, create: 1 }]);
    assert_eq!(one(t.event(net(1500), 20)), Some(acct(B)), "긍정 전제: 놓침 없으면 B");
    let before = t.unknown();
    t.lost();
    assert!(t.event(net(1500), 30).is_empty(), "놓친 뒤 옛 기억(B)을 쓰지 않음");
    assert!(t.unknown() > before, "모름으로 셈");
    assert!(t.wants(31).snapshot, "목록 다시 요청");
}

#[test]
fn g10_bad_session_field() {
    // U7: SessionID 칸이 없거나 이상하면 모름 — 세션 0(서비스) 길로 가지 않음
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, Some(A))]);
    t.services(100, vec![svc(1600, "X", 0x10, Some("LocalSystem"))]);
    for bad in [None, Some(""), Some("abc"), Some("-1"), Some("4294967295"), Some("999")] {
        assert!(t.event(start(1600, bad), 50).is_empty(), "SessionID {bad:?} — 모름");
        assert!(t.event(net(1600), 51).is_empty(), "SessionID {bad:?} 연결 — 모름(서비스 표에 있어도)");
    }
    assert_eq!(one(t.event(start(1600, Some("2")), 50)), Some(acct(A)), "긍정 전제: 세션 2 = A");
}

#[test]
fn g11_same_tick_reuse_and_fields() {
    // U6 ⓑ: 같은 틱에 B 끝·A 시작 → B의 늦은 줄은 A 아님. U24: SessionID 칸은 내보내는 칸 목록에 없음
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, Some(A)), sess(3, 0, Some(B))]);
    assert_eq!(one(t.event(start(1700, Some("3")), 10)), Some(acct(B)));
    assert_eq!(one(t.event(end(1700), 20)), Some(acct(B)));
    let out = t.event(start(1700, Some("2")), 20);
    assert_eq!(view(&out), vec![(1, "1700".to_string(), acct(A))], "같은 틱에 A가 받음");
    let kept = keep_fields(KP, 1, out[0].0.data.clone()).expect("시작 이벤트는 보냄");
    assert!(!kept.contains_key("SessionID"), "SessionID는 앱으로 안 감");
    assert!(t.event(net(1700), 20).is_empty(), "같은 틱의 늦은 줄은 A에게 안 감");
    assert_eq!(one(t.event(net(1700), 21)), Some(acct(A)), "다음 틱부터 A");
}

#[test]
fn g12_pending_limits() {
    let mut t = Tracker::new();
    // 표가 없을 때 시작 → 대기, PID마다 상한
    assert!(t.event(start(1800, Some("2")), 1).is_empty());
    for i in 0..100 {
        assert!(t.event(net(1800), 2 + i).is_empty(), "대기 중");
    }
    let out = t.sessions(200, vec![sess(2, 0, Some(A))]);
    assert!(!out.is_empty(), "긍정 전제: 표가 오면 묶어 둔 것을 내보냄");
    assert!(out.len() <= PENDING_PER_PID, "PID마다 상한 {PENDING_PER_PID}: {}", out.len());
    assert!(out.iter().all(|(_, o)| *o == acct(A)));
    // 2초 지나면 모름으로 내보냄(아무에게도 안 감)
    let before = t.unknown();
    assert!(t.event(start(1801, Some("2")), 300).is_empty());
    assert!(t.event(net(1801), 301).is_empty());
    assert!(t.tick(300 + PENDING_WAIT).is_empty(), "시간 지난 대기는 아무에게도 안 감");
    assert!(t.unknown() >= before + 2, "모름으로 셈");
    let late = t.sessions(400 + PENDING_WAIT, vec![sess(2, 0, Some(A))]);
    assert!(!view(&late).iter().any(|(_, p, _)| p == "1801"), "버린 대기는 다시 나오지 않음");
    // 모두 상한
    let mut t = Tracker::new();
    for p in 0..200u32 {
        let pid = 3000 + p * 4;
        t.event(start(pid, Some("2")), 1);
        for i in 0..40 {
            t.event(net(pid), 2 + i);
        }
    }
    let out = t.sessions(100, vec![sess(2, 0, Some(A))]);
    assert!(!out.is_empty(), "긍정 전제");
    assert!(out.len() <= PENDING_TOTAL, "모두 상한 {PENDING_TOTAL}: {}", out.len());
}

#[test]
fn g13_wants_rate() {
    // D-U8: 서비스 표는 1초에 한 번 이하. 세션 표·목록 요청
    let mut t = Tracker::new();
    assert!(t.wants(0).snapshot);
    t.snapshot(0, vec![]);
    assert!(!t.wants(1).snapshot);
    assert!(!t.wants(1).services && !t.wants(1).sessions, "대기 없으면 요청 없음");
    t.event(start(1900, Some("0")), 5);
    assert!(t.wants(5).services, "세션 0 대기 → 서비스 표");
    t.services(6, vec![]);
    assert!(!t.wants(7).services, "1초 안에는 다시 요청하지 않음");
    assert!(t.wants(6 + SERVICE_GRACE).services, "1초 뒤 다시");
    t.event(start(1901, Some("2")), 8);
    assert!(t.wants(8).sessions, "세션 ≥ 1 대기 → 세션 표");
}

#[test]
fn g14_big_snapshot() {
    // U22: 아주 큰 목록 — 기억 상한, 다른 주인으로 가지 않음
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, Some(A)), sess(3, 0, Some(B))]);
    let list: Vec<ProcFact> = (0..30_000u32).map(|i| ProcFact { pid: 8 + i * 4, session: if i < 100 { 2 } else { 3 }, create: 1 }).collect();
    t.snapshot(50, list);
    let last = 8 + 29_999 * 4;
    assert_eq!(one(t.event(net(last), 60)), Some(acct(B)), "긍정 전제: 최근 것은 기억");
    for i in 0..100u32 {
        let o = one(t.event(net(8 + i * 4), 60));
        assert!(o.is_none() || o == Some(acct(A)), "A의 프로세스는 A이거나 모름(B 아님)");
    }
    assert!(MAX_PIDS < 30_000);
}
