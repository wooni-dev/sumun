// [NET-10] Entra(회사·학교 Microsoft) 계정 SID `S-1-12-1-a-b-c-d`도 사람 계정으로.
// 사례 docs/ai/net10-cases.md E1·E2·E3·E4·E5·E6·E9·E10·E11·E12, 결정 D-E1 (가)+(다)·D-E2 (나)·D-E3 (가)·D-E4 (가)·D-E5 (가).
// "없다" 단언 앞에 긍정 전제(O30). 시각은 ETW 머리와 같은 100ns 단위 숫자.
use std::collections::BTreeMap;
use sumun::core::netconn::RawEvent;
use sumun::core::owner::{domain_sid_ok, person_sid, session_sid, SessionFact, Tracker};
use sumun::core::route::{owner_of_sid, Owner};

const X: &str = "S-1-12-1-1111111111-2222222222-3333333333-444444444";
const Y: &str = "S-1-5-21-1000000001-1000000002-1000000003-1001";
const E: &str = "S-1-12-1-1-2-3-4";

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
fn sess(id: u32, sid: &str) -> SessionFact {
    SessionFact { id, logon: 0, sid: Some((sid.to_string(), 1)) }
}
fn acct(s: &str) -> Owner {
    Owner::Account(s.to_string())
}
fn owners(out: Vec<(RawEvent, Owner)>) -> Vec<Owner> {
    out.into_iter().map(|(_, o)| o).collect()
}

#[test]
fn n1_person_sid_entra_forms() {
    // E1·E12 긍정 전제: 종류 1이고 조각 넷이면 받음, 돌려준 글자는 입력 바이트 그대로(E3)
    for s in [
        E,
        X,
        "S-1-12-1-0-0-0-0",
        "S-1-12-1-4294967295-4294967295-4294967295-4294967295",
        "S-1-12-1-500-1-2-3",
        "S-1-12-1-1-2-3-500",
    ] {
        assert_eq!(person_sid(s, 1).as_deref().map(str::as_bytes), Some(s.as_bytes()), "Entra 사람 계정: {s:?}");
    }
    // E1: 그룹·역할도 같은 꼴 — 종류 1만
    for u in [0u32, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, u32::MAX] {
        assert_eq!(person_sid(E, u), None, "종류 {u}는 사람 계정 아님");
    }
    // E2: 비슷한 앞부분·조각 수
    for s in [
        "S-1-12-1",
        "S-1-12-1-",
        "S-1-12-1-1-2-3",
        "S-1-12-1-1-2-3-4-5",
        "S-1-12-2-1-2-3-4",
        "S-1-12-0-1-2-3-4",
        "S-1-12-10-1-2-3-4",
        "S-1-12-11-1-2-3-4",
        "S-1-121-1-2-3-4",
        "S-1-1-0",
        "S-1-5-32-545",
        "S-1-5-11",
        "S-1-16-12288",
    ] {
        assert_eq!(person_sid(s, 1), None, "사람 계정 아님(E2): {s:?}");
    }
    // E3: 정규형 아닌 글자(D-E2 (나) — 새 꼴은 정규형만)
    for s in [
        "s-1-12-1-1-2-3-4",
        "S-1-12-1-01-2-3-4",
        "S-1-12-1-+1-2-3-4",
        "S-1-12-1-0x10-2-3-4",
        "S-1-12-1-4294967296-2-3-4",
        "S-1-12-1-12345678901-2-3-4",
        "S-1-12-1--2-3-4",
        "S-1-12-1-1-2-3-4-",
        " S-1-12-1-1-2-3-4",
        "S-1-12-1-1-2-3-4 ",
        "S-1-12-1-\u{FF11}-2-3-4",
        "S-1-0xC-1-1-2-3-4",
        "S-1-012-1-1-2-3-4",
        "S-1-12-01-1-2-3-4",
        "S-1-12-1-1-2-3-00",
    ] {
        assert_eq!(person_sid(s, 1), None, "정규형 아님(E3): {s:?}");
    }
}

#[test]
fn n2_domain_and_sid_form_bound() {
    // E10·D-E1 (다): AzureAD 도메인 ↔ S-1-12- 꼴
    for d in ["AzureAD", "azuread", "AZUREAD"] {
        assert!(domain_sid_ok(d, E), "긍정 전제: {d:?} + Entra SID");
    }
    for d in ["wooni", "CORP"] {
        assert!(domain_sid_ok(d, Y), "긍정 전제: {d:?} + 로컬·도메인 SID");
    }
    for d in ["CORP", "wooni", "Window Manager", "", "AzureAD ", " AzureAD", "AzureAD.", "xAzureAD", "Azure AD"] {
        assert!(!domain_sid_ok(d, E), "AzureAD 아닌 도메인 {d:?}의 Entra SID는 받지 않음");
    }
    for s in [Y, "S-1-5-90-0-1", "S-1-5-18"] {
        assert!(!domain_sid_ok("AzureAD", s), "AzureAD 이름이 {s:?}로 풀리면 받지 않음");
    }
}

#[test]
fn n3_session_sid_with_fake_lookup() {
    // E5·E6·E10: 조회 묶음(account_query → lookup → domain_sid_ok)
    let mut calls: Vec<String> = Vec::new();
    fn fake(ans: Option<(&str, u32)>) -> impl FnMut(&str) -> Option<(String, u32)> {
        let ans = ans.map(|(s, u)| (s.to_string(), u));
        move |_q: &str| ans.clone()
    }
    // 긍정 전제
    let mut seen = Vec::new();
    let got = session_sid("AzureAD", "john", |q| {
        seen.push(q.to_string());
        Some((E.to_string(), 1))
    });
    assert_eq!(got, Some((E.to_string(), 1)), "AzureAD\\john → Entra SID");
    assert_eq!(seen, vec![r"AzureAD\john".to_string()], "조회기에는 도메인\\이름 그대로");
    assert_eq!(session_sid("wooni", "wooni", fake(Some((Y, 1)))), Some((Y.to_string(), 1)), "로컬 계정 그대로");
    // E6: 조회 실패 → None
    assert_eq!(session_sid("AzureAD", "john", fake(None)), None, "조회 실패는 모름");
    // E10: 도메인과 꼴이 어긋나면 None
    assert_eq!(session_sid("CORP", "x", fake(Some((E, 1)))), None, "CORP 이름이 Entra SID로");
    assert_eq!(session_sid("AzureAD", "x", fake(Some(("S-1-5-90-0-1", 1)))), None, "AzureAD 이름이 DWM SID로");
    assert_eq!(session_sid("AzureAD", "x", fake(Some((Y, 1)))), None, "AzureAD 이름이 S-1-5-21로");
    // E5·D-E3 (가): '@'·빈 글자는 조회기에 가지 않음
    for (d, u) in [("AzureAD", "john@contoso.com"), ("", "john@contoso.com"), ("CORP", "")] {
        let got = session_sid(d, u, |q| {
            calls.push(q.to_string());
            Some((E.to_string(), 1))
        });
        assert_eq!(got, None, "조회하지 않음: {d:?} {u:?}");
    }
    assert!(calls.is_empty(), "조회기 부른 횟수 0: {calls:?}");
}

#[test]
fn n4_two_sessions_same_entra_sid_are_unknown() {
    // E4·D-E4 (가). 긍정 전제: 한 세션만 X면 X
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(1, X)]);
    assert_eq!(owners(t.event(start(500, "1"), 50)), vec![acct(X)], "세션 1 시작 줄은 X");
    assert_eq!(owners(t.event(net(500), 60)), vec![acct(X)], "세션 1 연결은 X");
    // 서로 다른 두 세션이 같은 Entra SID → 둘 다 모름
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(1, X), sess(2, X)]);
    let before = t.unknown();
    let mut got = Vec::new();
    got.extend(owners(t.event(start(600, "1"), 50)));
    got.extend(owners(t.event(net(600), 60)));
    got.extend(owners(t.event(start(700, "2"), 70)));
    got.extend(owners(t.event(net(700), 80)));
    assert!(!got.contains(&acct(X)), "같은 Entra SID 두 세션 줄은 X에게 0: {got:?}");
    assert!(got.is_empty(), "누구에게도 안 감: {got:?}");
    assert!(t.unknown() >= before + 4, "모름으로 셈: {} → {}", before, t.unknown());
}

#[test]
fn n5_entra_and_local_sessions_are_separate() {
    // E9·E11·D-E5 (가)
    assert_eq!(owner_of_sid(X), acct(X), "Entra SID는 계정 갈래");
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(1, X), sess(2, Y)]);
    assert_eq!(owners(t.event(start(500, "1"), 50)), vec![acct(X)], "세션 1(Entra X) 시작 줄은 X");
    assert_eq!(owners(t.event(net(500), 60)), vec![acct(X)], "세션 1 연결은 X만(Y 0)");
    assert_eq!(owners(t.event(start(600, "2"), 70)), vec![acct(Y)], "세션 2(로컬 Y) 시작 줄은 Y");
    assert_eq!(owners(t.event(net(600), 80)), vec![acct(Y)], "세션 2 연결은 Y만(X 0)");
}
