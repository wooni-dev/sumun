// [NET-3c] 서비스로 실행 — 판정과 차례(사례 docs/ai/net3c-cases.md C2~C7·C9~C11·C20·C25·C26, net3b-cases B25~B29·B32).
// 실제 SCM·토큰·ETW 대신 판정 함수와 가짜 환경(ServiceEnv)으로 본다. 실제 서비스 등록은 관리자 실측(사용자).
// C3(확인 값의 출처): 판정 함수의 입력은 토큰 사실과 ServiceMain 인자뿐이다 — 환경 변수 판은 net3c-collector.test.ts(C1·C23)에서 본다.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::parse_args;
use sumun::core::service::{
    check_args, check_token, control_action, handle_control, process_sddl, run, service_pipe_sddl, Control, Group, Refuse, Running, ServiceEnv, State, Status,
    StopSignal, TokenFacts, ACCEPTED_CONTROLS, ALLOWED_PRIVILEGES, ERROR_CALL_NOT_IMPLEMENTED, ERROR_SERVICE_SPECIFIC_ERROR, LOCAL_SERVICE, SERVICE_SID,
};
use sumun::core::svc_win::own_token_facts;

const OTHER_SERVICE_SID: &str = "S-1-5-80-2477142012-4261328225-404244848-3169865950-2534874079"; // sumun-collector2(J11)
const GOOD_ATTRS: u32 = 0x1 | 0x2 | 0x4; // MANDATORY·ENABLED_BY_DEFAULT·ENABLED

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

fn good() -> TokenFacts {
    TokenFacts {
        user: LOCAL_SERVICE.to_string(),
        groups: vec![
            Group { sid: "S-1-1-0".to_string(), attrs: GOOD_ATTRS },
            Group { sid: "S-1-5-6".to_string(), attrs: GOOD_ATTRS },
            Group { sid: SERVICE_SID.to_string(), attrs: GOOD_ATTRS },
        ],
        privileges: s(&["SeChangeNotifyPrivilege"]),
        restricted: false,
    }
}

fn with_service_group(sid: &str, attrs: u32) -> TokenFacts {
    let mut t = good();
    t.groups.retain(|g| g.sid != SERVICE_SID);
    t.groups.push(Group { sid: sid.to_string(), attrs });
    t
}

#[test]
fn s1_service_main_args_only_the_service_name() {
    // 긍정 전제: 서비스 이름 하나(대소문자 무시 — 같은 서비스 SID, J11)
    assert_eq!(check_args(&s(&["sumun-collector"])), Ok(()));
    assert_eq!(check_args(&s(&["SUMUN-COLLECTOR"])), Ok(()));
    let long = "a".repeat(32767);
    let many: Vec<String> = std::iter::once("sumun-collector".to_string()).chain((0..1000).map(|i| format!("x{i}"))).collect();
    let bad: Vec<Vec<String>> = vec![
        vec![],
        s(&["sumun-collector", "--etw"]),
        s(&["sumun-collector", ""]),
        s(&["sumun-collector", r"--pipe=\\.\pipe\x"]),
        s(&["sumun-collector", "--panic-test"]),
        s(&["sumun-collector2"]),
        s(&["sumun-collector "]),
        s(&["sumun-collector\0"]),
        s(&["sumun-collector\u{1}"]),
        vec![long],
        many,
    ];
    for b in bad {
        let t = Instant::now();
        assert_eq!(check_args(&b), Err(Refuse::Args), "ServiceMain 인자 거부: {:?}", b.iter().map(|x| x.chars().take(40).collect::<String>()).collect::<Vec<_>>());
        assert!(t.elapsed() < Duration::from_secs(1));
    }
}

#[test]
fn s2_token_account_and_service_sid_table() {
    // 긍정 전제 ⓘ
    assert_eq!(check_token(&good()), Ok(()));
    let mut cases: Vec<(&str, TokenFacts, Refuse)> = Vec::new();
    for (tag, user) in [
        ("ⓐ SYSTEM", "S-1-5-18"),
        ("ⓑ NETWORK SERVICE", "S-1-5-20"),
        ("ⓒ 사람 계정", "S-1-5-21-1111111111-2222222222-3333333333-1001"),
        ("ⓓ 가상 계정", SERVICE_SID),
        ("소문자 사용자", "s-1-5-19"),
        ("끝 공백", "S-1-5-19 "),
    ] {
        let mut t = good();
        t.user = user.to_string();
        cases.push((tag, t, Refuse::Account));
    }
    let mut none = good();
    none.groups.retain(|g| g.sid != SERVICE_SID);
    cases.push(("ⓔ 서비스 SID 없음", none, Refuse::ServiceSid));
    cases.push(("ⓕ 다른 서비스 SID", with_service_group(OTHER_SERVICE_SID, GOOD_ATTRS), Refuse::ServiceSid));
    cases.push(("ⓖ deny-only", with_service_group(SERVICE_SID, GOOD_ATTRS | 0x10), Refuse::ServiceSid));
    cases.push(("ⓖ 꺼짐", with_service_group(SERVICE_SID, 0x1 | 0x2), Refuse::ServiceSid));
    cases.push(("소문자 SID", with_service_group(&SERVICE_SID.to_lowercase(), GOOD_ATTRS), Refuse::ServiceSid));
    cases.push(("앞 0", with_service_group("S-1-5-80-04165368911-2811439426-1839246111-79248109-2647746887", GOOD_ATTRS), Refuse::ServiceSid));
    cases.push(("끝 공백 SID", with_service_group(&format!("{SERVICE_SID} "), GOOD_ATTRS), Refuse::ServiceSid));
    let mut restricted = good();
    restricted.restricted = true;
    cases.push(("ⓗ 제한 토큰(D-C1)", restricted, Refuse::Restricted));
    for (tag, t, want) in cases {
        assert_eq!(check_token(&t), Err(want), "{tag}");
    }
}

#[test]
fn s3_token_privileges_only_allowed_list() {
    assert_eq!(ALLOWED_PRIVILEGES, &["SeChangeNotifyPrivilege"], "D-C10 (가)");
    let with = |p: &[&str]| {
        let mut t = good();
        t.privileges = s(p);
        check_token(&t)
    };
    // 긍정 전제 ⓑ
    assert_eq!(with(&["SeChangeNotifyPrivilege"]), Ok(()));
    let default_ls = [
        "SeAssignPrimaryTokenPrivilege",
        "SeAuditPrivilege",
        "SeChangeNotifyPrivilege",
        "SeCreateGlobalPrivilege",
        "SeImpersonatePrivilege",
        "SeIncreaseQuotaPrivilege",
        "SeSystemtimePrivilege",
        "SeTimeZonePrivilege",
    ];
    assert_eq!(with(&default_ls), Err(Refuse::Privilege), "ⓐ LocalService 기본 목록");
    assert_eq!(with(&["SeChangeNotifyPrivilege", "SeImpersonatePrivilege"]), Err(Refuse::Privilege), "ⓒ 꺼진 특권도 있는 것");
    assert_eq!(with(&["SeChangeNotifyPrivilege", "SeFooPrivilege"]), Err(Refuse::Privilege), "ⓓ 모르는 이름");
    assert_eq!(with(&["sechangenotifyprivilege"]), Err(Refuse::Privilege), "이름은 글자 그대로");
}

#[test]
fn s4_refuse_codes_distinct_and_nonzero() {
    let all = [Refuse::Args, Refuse::Account, Refuse::Restricted, Refuse::ServiceSid, Refuse::Privilege, Refuse::Harden, Refuse::Pipe];
    let mut codes: Vec<u32> = all.iter().map(|r| r.code()).collect();
    assert!(codes.iter().all(|&c| c != 0), "0은 성공과 헷갈림: {codes:?}");
    codes.sort();
    codes.dedup();
    assert_eq!(codes.len(), all.len(), "번호가 서로 달라야 원인을 봄(D-C9)");
}

// SDDL의 ACE (종류, 권한, 주체) 목록
fn aces(sddl: &str) -> Vec<(String, String, String)> {
    let dacl = sddl.split("S:").next().unwrap_or("");
    let mut out = Vec::new();
    let mut rest = dacl;
    while let Some(i) = rest.find('(') {
        let Some(j) = rest[i..].find(')') else { break };
        let f: Vec<&str> = rest[i + 1..i + j].split(';').collect();
        if f.len() >= 6 {
            out.push((f[0].to_string(), f[2].to_string(), f[5].to_string()));
        }
        rest = &rest[i + j + 1..];
    }
    out
}

// 넓은 주체에게 쓰기·인스턴스 추가·권한 바꾸기를 주는 ACE(금지 — C9·C11)
fn forbidden(sddl: &str) -> Vec<String> {
    let wide = ["S-1-5-19", "LS", "S-1-5-20", "NS", "AU", "BU", "WD", "IU", "S-1-1-0", "S-1-5-11", "S-1-5-4", "S-1-5-32-545"];
    let mut bad = Vec::new();
    for (kind, rights, who) in aces(sddl) {
        if kind != "A" || !wide.iter().any(|w| w.eq_ignore_ascii_case(&who)) {
            continue;
        }
        let hit = if let Some(h) = rights.strip_prefix("0x") {
            let m = u32::from_str_radix(h, 16).unwrap_or(u32::MAX);
            // 쓰기(0x2)·인스턴스 추가(0x4)·DACL 쓰기·주인 쓰기·GA·GW
            m & (0x2 | 0x4 | 0x40000 | 0x80000 | 0x1000_0000 | 0x4000_0000) != 0
        } else {
            ["GA", "GW", "FA", "FW", "WD", "WO", "KA", "SD"].iter().any(|r| rights.contains(r))
        };
        if hit {
            bad.push(format!("({kind};;{rights};;;{who})"));
        }
    }
    bad
}

#[test]
fn s5_pipe_sddl_service_sid_and_owner_rights() {
    // 검사기 긍정 전제(O86 변이): 심은 금지 ACE를 잡는다
    assert!(!forbidden("D:P(A;;FA;;;LS)").is_empty());
    assert!(!forbidden("D:P(A;;0x4;;;AU)").is_empty());
    assert!(!forbidden("D:P(A;;WD;;;S-1-5-19)").is_empty());
    assert!(forbidden("D:P(A;;0x120189;;;IU)").is_empty(), "IU 읽기는 허용");
    let sd = service_pipe_sddl(SERVICE_SID).expect("서비스 SID로 SDDL");
    assert!(sd.starts_with("D:P"), "상속 막음: {sd}");
    let a = aces(&sd);
    let count = |k: &str, r: &str, w: &str| a.iter().filter(|(x, y, z)| x == k && y == r && z == w).count();
    assert_eq!(count("A", "FA", "SY"), 1, "{sd}");
    assert_eq!(count("A", "FA", SERVICE_SID), 1, "{sd}");
    assert_eq!(count("A", "0x120189", "IU"), 1, "{sd}");
    assert_eq!(count("A", "RC", "OW"), 1, "주인 권한은 읽기만(C10): {sd}");
    assert_eq!(a.iter().filter(|(_, _, w)| w == "OW").count(), 1, "OW ACE 하나: {sd}");
    assert_eq!(a.len(), 4, "그 밖 ACE 없음: {sd}");
    assert!(sd.ends_with("S:(ML;;NWNRNX;;;ME)"), "무결성 표지: {sd}");
    assert!(forbidden(&sd).is_empty(), "금지 ACE: {:?}", forbidden(&sd));
    assert!(!sd.contains("S-1-5-19") && !sd.contains(";LS)"), "토큰 사용자(LOCAL SERVICE)에 ACE 없음: {sd}");
    let bad = [
        "S-1-5-19",
        "S-1-5-18",
        "S-1-1-0",
        "",
        "S-1-5-80-",
        "S-1-5-80-1)(A;;FA;;;WD",
        &format!("{SERVICE_SID} "),
        "S-1-5-80-4165368911-2811439426-1839246111-79248109",
        &format!("{SERVICE_SID}-1"),
        "S-1-5-80-04165368911-2811439426-1839246111-79248109-2647746887",
        "S-1-5-80-4294967296-2811439426-1839246111-79248109-2647746887",
        &SERVICE_SID.to_lowercase(),
    ];
    for b in bad {
        assert!(service_pipe_sddl(b).is_err(), "잘못된 서비스 SID 거부: {b:?}");
        assert!(process_sddl(b).is_err(), "잘못된 서비스 SID 거부(프로세스): {b:?}");
    }
}

#[test]
fn s6_process_sddl_neighbors_get_nothing() {
    let sd = process_sddl(SERVICE_SID).expect("프로세스 SDDL");
    assert!(sd.starts_with("D:P"), "{sd}");
    let a = aces(&sd);
    assert!(a.iter().any(|(k, _, w)| k == "A" && w == "SY"), "{sd}");
    assert!(a.iter().any(|(k, _, w)| k == "A" && w == SERVICE_SID), "{sd}");
    assert_eq!(a.iter().filter(|(_, _, w)| w == "IU").map(|(_, r, _)| r.as_str()).collect::<Vec<_>>(), vec!["0x1000"], "대화형 사용자는 조회 제한 정보만(NET-4 D7): {sd}");
    assert_eq!(a.iter().filter(|(_, _, w)| w == "OW").map(|(_, r, _)| r.as_str()).collect::<Vec<_>>(), vec!["RC"], "주인 권한은 읽기만: {sd}");
    assert!(forbidden(&sd).is_empty(), "금지 ACE: {:?}", forbidden(&sd));
    assert!(!sd.contains("S-1-5-19") && !sd.contains(";LS)") && !sd.contains(";AU)") && !sd.contains(";WD)") && !sd.contains(";BU)"), "{sd}");
}

#[test]
fn s7_control_table() {
    assert_eq!(ACCEPTED_CONTROLS, 0x1 | 0x4, "STOP·SHUTDOWN만(PAUSE_CONTINUE·PRESHUTDOWN 없음 — D-C3)");
    assert_eq!(control_action(1), Control::Stop);
    assert_eq!(control_action(5), Control::Stop);
    assert_eq!(control_action(4), Control::Interrogate);
    let ignored = [2u32, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64, 65, 128, 200, 255, 256, 0, u32::MAX];
    for c in ignored {
        assert_eq!(control_action(c), Control::Ignore, "제어 {c}");
        let st = StopSignal::new();
        assert_eq!(handle_control(c, &st), ERROR_CALL_NOT_IMPLEMENTED, "제어 {c} 돌려주는 값");
        assert!(!st.is_requested(), "제어 {c}로 멈추지 않음");
    }
    let st = StopSignal::new();
    assert_eq!(handle_control(4, &st), 0);
    assert!(!st.is_requested(), "INTERROGATE는 상태만");
    for c in [1u32, 5] {
        let st = StopSignal::new();
        assert_eq!(handle_control(c, &st), 0);
        assert!(st.is_requested(), "제어 {c}는 멈춤 요청(긍정 전제)");
    }
}

// 가짜 환경: 부른 차례와 알린 상태를 적는다
#[derive(Default)]
struct Log {
    calls: Vec<&'static str>,
    reports: Vec<Status>,
}

struct FakeRunning(Arc<Mutex<Log>>);
impl Running for FakeRunning {
    fn stop(self: Box<Self>) {
        self.0.lock().unwrap().calls.push("stop");
    }
}

struct Fake {
    log: Arc<Mutex<Log>>,
    token: Result<TokenFacts, String>,
    harden: Result<(), String>,
    serve_ok: bool,
    serve_sleep: Duration,
}

impl Fake {
    fn new() -> Fake {
        Fake { log: Arc::default(), token: Ok(good()), harden: Ok(()), serve_ok: true, serve_sleep: Duration::ZERO }
    }
}

impl ServiceEnv for Fake {
    fn report(&mut self, s: Status) {
        self.log.lock().unwrap().reports.push(s);
    }
    fn token(&mut self) -> Result<TokenFacts, String> {
        self.log.lock().unwrap().calls.push("token");
        self.token.clone()
    }
    fn harden(&mut self) -> Result<(), String> {
        self.log.lock().unwrap().calls.push("harden");
        self.harden.clone()
    }
    fn serve(&mut self) -> Result<Box<dyn Running>, String> {
        self.log.lock().unwrap().calls.push("serve");
        std::thread::sleep(self.serve_sleep);
        if self.serve_ok {
            Ok(Box::new(FakeRunning(self.log.clone())))
        } else {
            Err("가짜 파이프 실패".to_string())
        }
    }
}

fn states(l: &Log) -> Vec<State> {
    l.reports.iter().map(|r| r.state).collect()
}

#[test]
fn s8_run_order_when_all_checks_pass() {
    let mut f = Fake::new();
    let log = f.log.clone();
    let stop = StopSignal::new();
    let st = stop.clone();
    let lg = log.clone();
    let asker = std::thread::spawn(move || {
        let t = Instant::now();
        while !states(&lg.lock().unwrap()).contains(&State::Running) && t.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        handle_control(1, &st);
    });
    let t = Instant::now();
    run(&mut f, &s(&["sumun-collector"]), &stop);
    asker.join().unwrap();
    assert!(t.elapsed() < Duration::from_secs(5), "RUNNING 뒤 멈춤 요청으로 끝남");
    let l = log.lock().unwrap();
    assert_eq!(l.calls, vec!["token", "harden", "serve", "stop"], "확인 → 보호 → 파이프 → 멈춤(C25)");
    assert_eq!(states(&l), vec![State::StartPending, State::Running, State::StopPending, State::Stopped]);
    assert_eq!(l.reports[0].accepted, ACCEPTED_CONTROLS, "시작 도중에도 멈춤을 받음");
    assert_eq!(l.reports[1].accepted, ACCEPTED_CONTROLS);
    let last = l.reports.last().unwrap();
    assert_eq!((last.win32_exit, last.specific), (0, 0), "정상 멈춤");
}

#[test]
fn s9_refusals_stop_before_anything_else() {
    type Setup = fn(&mut Fake);
    let cases: Vec<(&str, Vec<String>, Setup, Vec<&str>, Refuse)> = vec![
        ("인자", s(&["sumun-collector", "--etw"]), |_| {}, vec![], Refuse::Args),
        ("토큰 못 읽음", s(&["sumun-collector"]), |f| f.token = Err("x".to_string()), vec!["token"], Refuse::Account),
        ("SYSTEM", s(&["sumun-collector"]), |f| f.token.as_mut().unwrap().user = "S-1-5-18".to_string(), vec!["token"], Refuse::Account),
        ("서비스 SID 없음", s(&["sumun-collector"]), |f| f.token.as_mut().unwrap().groups.clear(), vec!["token"], Refuse::ServiceSid),
        ("특권", s(&["sumun-collector"]), |f| f.token.as_mut().unwrap().privileges.push("SeImpersonatePrivilege".to_string()), vec!["token"], Refuse::Privilege),
        ("보호 실패", s(&["sumun-collector"]), |f| f.harden = Err("x".to_string()), vec!["token", "harden"], Refuse::Harden),
        ("파이프 실패", s(&["sumun-collector"]), |f| f.serve_ok = false, vec!["token", "harden", "serve"], Refuse::Pipe),
    ];
    for (tag, argv, setup, want_calls, why) in cases {
        let mut f = Fake::new();
        setup(&mut f);
        let log = f.log.clone();
        let t = Instant::now();
        run(&mut f, &argv, &StopSignal::new());
        assert!(t.elapsed() < Duration::from_secs(1), "{tag}: 바로 끝남");
        let l = log.lock().unwrap();
        assert_eq!(l.calls, want_calls, "{tag}: 확인 실패 뒤 일 0번(C25)");
        assert!(!states(&l).contains(&State::Running), "{tag}: RUNNING 없음");
        let last = l.reports.last().copied();
        assert_eq!(last.map(|r| r.state), Some(State::Stopped), "{tag}");
        assert_eq!(last.map(|r| (r.win32_exit, r.specific)), Some((ERROR_SERVICE_SPECIFIC_ERROR, why.code())), "{tag}: STOPPED + 1066 + 정한 번호(D-C9)");
    }
}

#[test]
fn s10_stop_during_start_pending() {
    // 시작 전에 이미 멈춤 요청 → 파이프 0
    let mut f = Fake::new();
    let log = f.log.clone();
    let stop = StopSignal::new();
    handle_control(1, &stop);
    run(&mut f, &s(&["sumun-collector"]), &stop);
    {
        let l = log.lock().unwrap();
        assert!(!l.calls.contains(&"serve"), "멈춤 요청 뒤 파이프 만들지 않음: {:?}", l.calls);
        assert!(!states(&l).contains(&State::Running));
        assert_eq!(l.reports.last().map(|r| (r.state, r.win32_exit)), Some((State::Stopped, 0)));
    }
    // 파이프를 만드는 동안(2초) 온 멈춤 요청: 처리기는 100ms 안에 돌아오고, 서비스는 RUNNING 없이 멈춤
    let mut f = Fake::new();
    f.serve_sleep = Duration::from_secs(2);
    let log = f.log.clone();
    let stop = StopSignal::new();
    let st = stop.clone();
    let lg = log.clone();
    let asker = std::thread::spawn(move || {
        while !lg.lock().unwrap().calls.contains(&"serve") {
            std::thread::sleep(Duration::from_millis(5));
        }
        let t = Instant::now();
        let r = handle_control(1, &st);
        (r, t.elapsed())
    });
    let t = Instant::now();
    run(&mut f, &s(&["sumun-collector"]), &stop);
    let (r, took) = asker.join().unwrap();
    assert_eq!(r, 0);
    assert!(took < Duration::from_millis(100), "처리기는 기다리지 않음(C7): {took:?}");
    assert!(t.elapsed() < Duration::from_secs(4), "파이프 만들기가 끝나면 곧 멈춤");
    let l = log.lock().unwrap();
    assert_eq!(l.calls, vec!["token", "harden", "serve", "stop"], "만든 파이프는 닫음");
    assert!(!states(&l).contains(&State::Running), "{:?}", states(&l));
    assert_eq!(l.reports.last().map(|r| (r.state, r.win32_exit)), Some((State::Stopped, 0)));
}

#[test]
fn s11_own_token_facts_reads_this_process() {
    let t = own_token_facts().expect("이 프로세스 토큰 읽기");
    assert!(t.user.starts_with("S-1-5-21-"), "일반 사용자 계정: {}", t.user);
    assert!(t.groups.iter().any(|g| g.sid == "S-1-1-0" && g.attrs & 0x4 != 0), "Everyone 그룹(켜짐) — 그룹 읽기 긍정 전제: {:?}", t.groups);
    assert!(t.privileges.iter().any(|p| p == "SeChangeNotifyPrivilege"), "특권 이름 읽기 긍정 전제: {:?}", t.privileges);
    assert!(!t.restricted);
    assert_eq!(check_token(&t), Err(Refuse::Account), "일반 사용자로는 서비스 확인 통과 못함");
}

#[test]
fn s12_debug_panic_test_argument() {
    let p = r"--pipe=\\.\pipe\sumun-net3c-a";
    let ok = parse_args(&s(&["--panic-test", p]), true).expect("디버그 --panic-test");
    assert!(ok.panic_test, "긍정 전제");
    assert!(!ok.etw && ok.replay.is_none());
    assert!(!parse_args(&s(&[p]), true).unwrap().panic_test, "없으면 꺼짐");
    for b in [s(&["--panic-test", "--panic-test", p]), s(&["--panic-test", "--etw", p]), s(&["--panic-test"])] {
        assert!(parse_args(&b, true).is_err(), "디버그에서 거부: {b:?}");
    }
    assert!(parse_args(&s(&["--panic-test"]), false).is_err(), "릴리스는 거부(C20)");
}
