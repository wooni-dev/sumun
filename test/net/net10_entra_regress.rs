// [NET-10] 회귀(구현 전에도 통과해야 정상 — O9): Entra 꼴을 더해도 기존 판정은 그대로.
// 사례 docs/ai/net10-cases.md E5(함수 몫)·E6(Tracker 몫)·E8·E9(긍정 전제). "없다" 단언 앞에 긍정 전제(O30).
use std::collections::BTreeMap;
use sumun::core::netconn::RawEvent;
use sumun::core::owner::{account_query, person_sid, SessionFact, Tracker};
use sumun::core::route::{owner_of_sid, Owner};

const A: &str = "S-1-5-21-147334141-197386977-3061153695-1001";

fn ev(provider: &str, id: u32, header_pid: u32, pairs: &[(&str, &str)]) -> RawEvent {
    let data: BTreeMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    RawEvent { provider: provider.to_string(), id, header_pid, data }
}
fn net(pid: u32) -> RawEvent {
    let p = pid.to_string();
    ev("Microsoft-Windows-Kernel-Network", 10, 4, &[("PID", &p), ("size", "1"), ("daddr", "192.0.2.77"), ("dport", "9")])
}
fn start(pid: u32, session: &str) -> RawEvent {
    let p = pid.to_string();
    ev(
        "Microsoft-Windows-Kernel-Process",
        1,
        4,
        &[("ProcessID", p.as_str()), ("ImageName", r"\Device\HarddiskVolume9\Users\b\x.exe"), ("ParentProcessID", "4"), ("SessionID", session)],
    )
}
fn owners(out: Vec<(RawEvent, Owner)>) -> Vec<Owner> {
    out.into_iter().map(|(_, o)| o).collect()
}

#[test]
fn r1_local_and_domain_person_sid_unchanged() {
    // E8 긍정 전제
    assert_eq!(person_sid(A, 1), Some(A.to_string()), "기존 사람 계정");
    for (s, u) in [
        ("S-1-5-90-0-1", 1),
        ("S-1-5-96-0-1", 1),
        ("S-1-5-21-1-2-3", 1),
        ("S-1-5-21-1-2-3-4-5", 1),
        ("S-1-5-21-1-2-3-1001", 2),
        ("S-1-5-18", 1),
        ("S-1-5-80-1-2-3-4-5", 1),
    ] {
        assert_eq!(person_sid(s, u), None, "사람 계정 아님(E8): {s:?} 종류 {u}");
    }
}

#[test]
fn r2_owner_of_sid_system_still_system() {
    // E9 긍정 전제: 분류기가 시스템을 실제로 잡음
    for s in ["S-1-5-90-0-1", "S-1-5-18", "S-1-5-19", "S-1-5-20"] {
        assert_eq!(owner_of_sid(s), Owner::System, "시스템: {s:?}");
    }
    assert_eq!(owner_of_sid(A), Owner::Account(A.to_string()), "사람 계정은 계정 갈래");
}

#[test]
fn r3_failed_lookup_is_unknown_not_system() {
    // E6(Tracker 몫): 조회 실패(sid None) 세션의 줄은 누구에게도 안 감
    let mut t = Tracker::new();
    t.sessions(100, vec![SessionFact { id: 2, logon: 0, sid: Some((A.to_string(), 1)) }, SessionFact { id: 3, logon: 0, sid: None }]);
    assert_eq!(owners(t.event(start(500, "2"), 50)), vec![Owner::Account(A.to_string())], "긍정 전제: 세션 2는 A");
    let before = t.unknown();
    let mut got = owners(t.event(start(600, "3"), 60));
    got.extend(owners(t.event(net(600), 70)));
    assert!(got.is_empty(), "조회 실패 세션 줄은 시스템으로도 안 감: {got:?}");
    assert!(t.unknown() >= before + 2, "모름으로 셈");
}

#[test]
fn r4_account_query_rejects_upn_and_empty() {
    // E5(함수 몫)·D-E3 (가)
    assert_eq!(account_query("AzureAD", "john"), Some(r"AzureAD\john".to_string()), "긍정 전제");
    for (d, u) in [("AzureAD", "john@contoso.com"), ("", "john@contoso.com"), ("CORP", "")] {
        assert_eq!(account_query(d, u), None, "조회하지 않음: {d:?} {u:?}");
    }
}
