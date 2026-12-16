// [NET-3b] 계정 거르기 자리(결정 D2 (나)·D-B1 실측 전 규칙 (라)·D-B2 (가)·D-B3 (나)): 이벤트 → 계정, 보내는 칸 목록,
// 허브의 계정별 전달·신원 모르는 연결·계정마다 상한(D-M5 (나)), 세션 이름·상태 줄, 디버그 `--etw` 인자.
// 사례 docs/ai/net3b-cases.md B1·B3·B6·B7·B8·B10·B12·B14·B15·B22·B23·B32, net3-cases M6·M7. "없다" 단언 앞에 긍정 전제(O30).
// 시각(ts)은 ETW 이벤트 머리의 시각(100ns 단위)과 같은 꼴의 숫자 — 늦게 온 이벤트가 그 PID를 새로 받은 프로세스에 붙지 않게(B6 ⓓ).
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{parse_args, Client, Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};
use sumun::core::netconn::RawEvent;
use sumun::core::route::{keep_fields, owner_of_sid, start_failed_line, status_line, trace_name, Owner, Owners, MAX_PIDS};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const DNS: &str = "Microsoft-Windows-DNS-Client";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const A: &str = "S-1-5-21-1000000001-1000000002-1000000003-1001";
const B: &str = "S-1-5-21-1000000001-1000000002-1000000003-1002";

fn ev(provider: &str, id: u32, header_pid: u32, pairs: &[(&str, &str)]) -> RawEvent {
    let data: BTreeMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    RawEvent { provider: provider.to_string(), id, header_pid, data }
}
fn net(pid: u32) -> RawEvent {
    let p = pid.to_string();
    ev(KN, 10, 4, &[("PID", &p), ("size", "1"), ("daddr", "1"), ("dport", "80")])
}
fn start(pid: u32, parent: u32) -> RawEvent {
    let p = pid.to_string();
    ev(KP, 1, parent, &[("ProcessID", &p), ("ImageName", r"\Device\HarddiskVolume9\Test\x.exe")])
}
fn end(pid: u32) -> RawEvent {
    let p = pid.to_string();
    ev(KP, 2, 4, &[("ProcessID", &p)])
}
fn dns(header_pid: u32) -> RawEvent {
    ev(DNS, 3008, header_pid, &[("QueryName", "b-mark.invalid"), ("QueryResults", "192.0.2.77;")])
}
fn acct(s: &str) -> Option<Owner> {
    Some(Owner::Account(s.to_string()))
}

#[test]
fn r1_owner_by_event_kind() {
    let mut o = Owners::new();
    o.learn(100, A, 0);
    o.learn(200, B, 0);
    o.learn(300, "S-1-5-18", 0);
    assert_eq!(o.route(&net(100), 10), acct(A), "Kernel-Network는 내용 PID의 계정");
    assert_eq!(o.route(&net(200), 10), acct(B));
    assert_eq!(o.route(&net(300), 10), Some(Owner::System), "SYSTEM 프로세스");
    assert_eq!(o.route(&net(4), 10), Some(Owner::System), "System(4)");
    assert_eq!(o.route(&net(0), 10), Some(Owner::System), "Idle(0)");
    // B3: 머리 PID 4로 오는 Kernel-Network는 머리 PID로 판정하지 않음
    assert_eq!(o.route(&ev(KN, 10, 4, &[("PID", "200")]), 10), acct(B), "머리 4여도 내용 PID(B)");
    // DNS-Client: 내용에 다른 PID가 있어도 머리 PID(쓴 프로그램)로
    let forged = ev(DNS, 3008, 200, &[("QueryName", "a.example"), ("QueryResults", "192.0.2.1;"), ("PID", "100")]);
    assert_eq!(o.route(&forged, 10), acct(B), "가짜 DNS 이벤트는 쓴 프로그램 계정으로");
    // Kernel-Process: 머리 PID(부모 = A)가 아니라 내용 ProcessID로. 끝 이벤트는 그 계정으로 보낸 뒤 지움
    assert_eq!(o.route(&end(200), 20), acct(B), "끝 이벤트는 그 프로세스 계정");
    assert_eq!(o.route(&net(200), 21), None, "끝난 PID는 모름");
}

#[test]
fn r2_system_boundary_by_sid_not_session() {
    for s in ["S-1-5-18", "S-1-5-19", "S-1-5-20", "S-1-5-80-1-2-3-4-5", "S-1-5-82-1-2-3-4-5", "S-1-5-90-0-1", "S-1-5-96-0-1"] {
        assert_eq!(owner_of_sid(s), Owner::System, "시스템: {s}");
    }
    for s in [A, "S-1-5-21-1-2-3-500", "S-1-5-800-1", "S-1-5-8", "S-1-5-180", "S-1-5-18-1", "S-1-5-80", "S-1-5-7", "S-1-1-0", "", "garbage"] {
        assert_eq!(owner_of_sid(s), Owner::Account(s.to_string()), "시스템 아님(계정으로 봄): {s:?}");
    }
}

#[test]
fn r3_unknown_is_not_sent_and_counted() {
    let mut o = Owners::new();
    o.learn(100, A, 0);
    assert_eq!(o.route(&net(100), 1), acct(A), "긍정 전제");
    assert_eq!(o.unknown(), 0);
    assert_eq!(o.route(&net(999), 1), None, "모르는 PID");
    assert_eq!(o.route(&ev(KN, 10, 4, &[("PID", "abc")]), 1), None, "PID 칸이 숫자 아님");
    assert_eq!(o.route(&ev(KN, 10, 4, &[]), 1), None, "PID 칸 없음");
    assert_eq!(o.route(&dns(999), 1), None, "모르는 머리 PID");
    assert_eq!(o.unknown(), 4, "계정 모름 수(D-B2)");
    assert_eq!(o.route(&ev("Other-Provider", 1, 100, &[]), 1), None, "모르는 공급자");
    assert_eq!(o.unknown(), 4, "모르는 공급자는 셈에 안 넣음");
    // 시작 전부터 있던 프로세스(B5): 배운 적 없으면 모름
    assert_eq!(o.route(&net(4242), 1), None);
}

#[test]
fn r4_pid_reuse_order_and_late_events() {
    let mut o = Owners::new();
    // ⓐ B 시작(p) → B 연결 → B 끝 → A 시작(p) → A 연결
    let p = 600;
    assert_eq!(o.route(&start(p, 1), 100), None, "시작 이벤트만으로는 계정 모름(D-B1 (라))");
    o.learn(p, B, 100);
    assert_eq!(o.route(&net(p), 110), acct(B), "B 연결");
    assert_eq!(o.route(&end(p), 120), acct(B), "B 끝");
    assert_eq!(o.route(&start(p, 1), 130), None, "A 시작");
    assert_eq!(o.route(&net(p), 131), None, "A를 배우기 전 연결은 모름(B에게 가지 않음)");
    o.learn(p, A, 130);
    assert_eq!(o.route(&net(p), 140), acct(A), "긍정 전제: A를 배운 뒤 A 연결은 A");
    // ⓓ B의 DNS(머리 p)가 A 시작 뒤에 늦게 도착 — 시각은 A 시작보다 앞 → A에게 가지 않음
    assert_eq!(o.route(&dns(p), 115), None, "A 시작 전 시각의 늦은 이벤트는 모름");
    assert_eq!(o.route(&net(p), 125), None, "A 시작 전 시각의 늦은 연결도 모름");
    // ⓑ 끝 이벤트를 놓쳐도: 새 시작이 옛 계정을 지움
    o.learn(700, B, 0);
    assert_eq!(o.route(&start(700, 1), 50), None, "B 끝을 놓친 채 새 시작");
    assert_eq!(o.route(&net(700), 51), None, "새 프로세스에 옛 계정(B)이 붙지 않음");
    // 배운 시각보다 앞선 이벤트는 그 계정이 아님
    o.learn(800, A, 1000);
    assert_eq!(o.route(&net(800), 999), None, "배운 프로세스가 생기기 전 시각");
    assert_eq!(o.route(&net(800), 1000), acct(A), "긍정 전제: 같은 시각부터는 A");
}

#[test]
fn r5_owner_table_is_bounded() {
    let mut o = Owners::new();
    o.learn(1, B, 0);
    assert_eq!(o.route(&net(1), 1), acct(B), "긍정 전제");
    for pid in 10..(10 + MAX_PIDS as u32 + 5_000) {
        o.learn(pid, A, 0);
    }
    assert!(o.len() <= MAX_PIDS, "기억 수 상한: {}", o.len());
    assert_eq!(o.route(&net(1), 1), None, "밀려난 B는 모름(허용으로 다루지 않음 — B7)");
    assert_eq!(o.route(&net(10 + MAX_PIDS as u32 + 4_999), 1), acct(A), "최근 것은 남음");
}

#[test]
fn r6_only_listed_events_and_fields_are_sent() {
    let full = |pairs: &[(&str, &str)]| -> BTreeMap<String, String> { pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect() };
    let kn = full(&[("PID", "1"), ("size", "2"), ("daddr", "3"), ("saddr", "4"), ("dport", "5"), ("sport", "6"), ("seqnum", "7"), ("connid", "8"), ("provider", "x"), ("lost", "9"), ("hb", "1"), ("sumun_collector", "1")]);
    for id in [10, 11, 12, 13, 26, 27, 28, 29, 42, 43, 58, 59] {
        let k = keep_fields(KN, id, kn.clone());
        assert_eq!(
            k.as_ref().map(|m| m.keys().cloned().collect::<Vec<_>>()),
            Some(vec!["PID", "daddr", "dport", "saddr", "size", "sport"].into_iter().map(String::from).collect()),
            "KN {id} 칸 목록"
        );
    }
    for id in [14, 15, 16, 17, 18, 30, 31, 32, 34, 49, 9999] {
        assert_eq!(keep_fields(KN, id, kn.clone()), None, "KN 목록 밖 Id {id}");
    }
    let d = full(&[("QueryName", "a"), ("QueryResults", "b"), ("QueryType", "1"), ("DnsServerIpAddress", "192.0.2.53"), ("PID", "5")]);
    assert_eq!(keep_fields(DNS, 3008, d.clone()), Some(full(&[("QueryName", "a"), ("QueryResults", "b")])));
    for id in [3006, 3009, 3018, 3020, 1001] {
        assert_eq!(keep_fields(DNS, id, d.clone()), None, "DNS 목록 밖 Id {id}");
    }
    let k = full(&[("ProcessID", "5"), ("ImageName", "x"), ("ParentProcessID", "1"), ("SessionID", "1"), ("PackageFullName", "p")]);
    assert_eq!(keep_fields(KP, 1, k.clone()), Some(full(&[("ProcessID", "5"), ("ImageName", "x")])));
    assert_eq!(keep_fields(KP, 2, k.clone()), Some(full(&[("ProcessID", "5"), ("ImageName", "x")])));
    for id in [3, 5, 6, 10] {
        assert_eq!(keep_fields(KP, id, k.clone()), None, "KP 목록 밖 Id {id}");
    }
    assert_eq!(keep_fields("Microsoft-Windows-WinINet", 1, k), None, "목록 밖 공급자");
}

#[test]
fn r7_names_and_status_lines() {
    assert_eq!(trace_name(false, 1234, 0x00ab_cdef), "sumun-collector-1234-00abcdef");
    assert_eq!(trace_name(true, 1234, 0x00ab_cdef), "sumun-collector-dbg-1234-00abcdef", "디버그 앞머리 따로(B22)");
    assert_ne!(trace_name(false, 1, 2), trace_name(false, 1, 3), "실행마다 다른 꼬리");
    for l in [status_line(0, 0), status_line(u64::MAX, 3), start_failed_line(5)] {
        let v: serde_json::Value = serde_json::from_str(&l).unwrap_or(serde_json::Value::Null);
        assert!(v.is_object(), "JSON 한 줄: {l:?}");
        assert!(!l.contains('\n') && !l.contains('\r'));
    }
    assert_eq!(status_line(7, 2), r#"{"lost":7,"unowned":2}"#);
    assert_eq!(start_failed_line(5), r#"{"collector_error":"start","code":5}"#);
}

#[test]
fn r8_debug_etw_argument() {
    let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<String>>();
    let p = r"--pipe=\\.\pipe\sumun-net3b-arg";
    let ok = parse_args(&a(&[p, "--etw"]), true);
    assert!(ok.is_ok(), "디버그 --etw: {ok:?}");
    let ok = ok.unwrap();
    assert!(ok.etw && ok.replay.is_none());
    assert!(!parse_args(&a(&[p]), true).map(|x| x.etw).unwrap_or(true), "--etw 없으면 꺼짐");
    for bad in [a(&[p, "--etw", "--etw"]), a(&[p, "--etw", r"--replay=C:\Windows\win.ini"]), a(&[p, "--ETW"]), a(&[p, "--etw=1"]), a(&["--etw"])] {
        assert!(parse_args(&bad, true).is_err(), "디버그에서 거부: {bad:?}");
    }
    // 릴리스: 인자 0개만(서비스용 — etw), --etw도 거부(B32)
    let rel = parse_args(&[], false);
    assert!(rel.as_ref().map(|r| r.etw).unwrap_or(false), "릴리스 인자 0개는 실제 원천: {rel:?}");
    assert!(parse_args(&a(&["--etw"]), false).is_err());
}

// ---- 허브: 계정별 전달·신원 모르는 연결·계정마다 상한

#[derive(Default)]
struct Log {
    publishers: Vec<Publisher>,
}
struct TestSource(Arc<Mutex<Log>>);
impl Source for TestSource {
    fn start(&mut self, out: Publisher) {
        self.0.lock().unwrap().publishers.push(out);
    }
    fn stop(&mut self) {}
}
fn hub(limits: HubLimits) -> (Hub, Arc<Mutex<Log>>) {
    let log = Arc::new(Mutex::new(Log::default()));
    (Hub::new(Box::new(TestSource(log.clone())), limits), log)
}
fn quick() -> HubLimits {
    HubLimits { heartbeat: Duration::from_millis(100), ..HubLimits::default() }
}
// 판 줄·심장 박동을 뺀 받은 줄
fn lines(c: &Client) -> Vec<String> {
    let mut out = Vec::new();
    let end = Instant::now() + Duration::from_millis(300);
    while Instant::now() < end {
        let Some(b) = c.next() else { break };
        for l in String::from_utf8_lossy(&b).lines() {
            if l != HELLO && l != HEARTBEAT {
                out.push(l.to_string());
            }
        }
    }
    out
}

#[test]
fn h1_account_lines_go_to_that_account_and_system_to_identified() {
    let (h, log) = hub(quick());
    let any = h.attach();
    let unk = h.attach_unknown();
    let ca = h.attach_account(A);
    let cb = h.attach_account(B);
    assert!(any.is_some() && unk.is_some() && ca.is_some() && cb.is_some(), "네 클라이언트가 붙음");
    let (any, unk, ca, cb) = (any.unwrap(), unk.unwrap(), ca.unwrap(), cb.unwrap());
    let p = log.lock().unwrap().publishers.last().cloned();
    assert!(p.is_some(), "원천 시작");
    let p = p.unwrap();
    assert!(p.publish_to("la", &Owner::Account(A.into())));
    assert!(p.publish_to("lb", &Owner::Account(B.into())));
    assert!(p.publish_to("sys", &Owner::System));
    assert!(p.publish("plain"));
    assert_eq!(lines(&ca), vec!["la", "sys", "plain"], "계정 A 앱");
    assert_eq!(lines(&cb), vec!["lb", "sys", "plain"], "계정 B 앱");
    assert_eq!(lines(&unk), vec!["plain"], "신원 모르는 연결은 계정 줄(시스템 포함) 0 — B1");
    assert_eq!(lines(&any), vec!["la", "lb", "sys", "plain"], "시험용 attach()는 모두");
}

#[test]
fn h2_caps_unknown_pool_and_per_account() {
    let (h, _log) = hub(HubLimits { max_clients: 3, max_per_account: 2, ..quick() });
    let u: Vec<_> = (0..3).map(|_| h.attach_unknown()).collect();
    assert!(u.iter().all(|c| c.is_some()), "신원 모름 3");
    assert!(h.attach_unknown().is_none(), "신원 모름 넷째는 거부");
    let a1 = h.attach_account(A);
    let a2 = h.attach_account(A);
    assert!(a1.is_some() && a2.is_some(), "신원 모르는 연결이 자리를 다 써도 신원 있는 앱은 붙음(B23 ⓒ)");
    assert!(h.attach_account(A).is_none(), "같은 계정 셋째는 거부(B23 ⓓ)");
    let b1 = h.attach_account(B);
    assert!(b1.is_some(), "다른 계정은 붙음");
    assert!(h.attach_account("S-1-5-21-9-9-9-1003").is_none(), "신원 있는 연결 전체 상한 3");
    drop(a1);
    assert!(h.attach_account(A).is_some(), "자리가 나면 다시 받음");
    let d = HubLimits::default();
    assert_eq!((d.max_clients, d.max_per_account), (8, 4), "기본값");
    drop((u, a2, b1));
}
