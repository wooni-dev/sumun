// [NET-12] 앱 쪽 이름 줄(docs/ai/net8-cases.md P5·P6ⓑ·P8~P11·P13·P17~P19·P22·P36, progress.md "[NET-12] 계획" D-P3·D-P5·D-P6·D-P8)
// - 분류: `{"proc_name":{"pid":N,"name":"…"}}`만 이름 줄, 나머지 꼴은 버린 줄(P36)
// - 표: 목록 이름 줄은 listed(경로 없음)·합계 열쇠 따로(D-P3), 같은 이름이면 무시·다르면 새 세대(D-P5 (다)), `(pid N)` 옛 줄 그대로(D-P6 (나))
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use sumun::core::collector::HELLO;
use sumun::core::net_client::{classify, Msg, Session, Step};
use sumun::core::net_client_win::Sink;
use sumun::core::net_link::{ConnPage, ConnView, NetLink, ProgView};
use sumun::core::netconn::RawEvent;

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const DNS: &str = "Microsoft-Windows-DNS-Client";
const LISTED_TEXT: &str = "경로 모름 — 먼저 돌던 프로그램";

fn ev(provider: &str, id: u32, header_pid: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid, data }
}
fn start(pid: u32, image: &str) -> RawEvent {
    ev(KP, 1, 4, &[("ProcessID", pid.to_string()), ("ImageName", image.to_string())])
}
fn stop(pid: u32) -> RawEvent {
    ev(KP, 2, 4, &[("ProcessID", pid.to_string()), ("ImageName", String::new())])
}
fn addr(n: u32) -> [u8; 4] {
    [192, 0, 2, (n + 1) as u8]
}
fn tcp(id: u32, pid: u32, n: u32, size: u64) -> RawEvent {
    let a = u32::from_le_bytes(addr(n)).to_string();
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, id, 4, &[("PID", pid.to_string()), ("size", size.to_string()), ("daddr", a), ("dport", be(80)), ("sport", be(20000 + n as u16))])
}
fn open(pid: u32, n: u32) -> RawEvent {
    tcp(12, pid, n, 0)
}
fn sent(pid: u32, n: u32, size: u64) -> RawEvent {
    tcp(10, pid, n, size)
}
fn dns(pid: u32, n: u32, name: &str) -> RawEvent {
    let a = addr(n);
    ev(DNS, 3008, pid, &[("QueryName", name.to_string()), ("QueryResults", format!("{}.{}.{}.{};", a[0], a[1], a[2], a[3]))])
}

fn link() -> (NetLink, Arc<AtomicBool>) {
    let p = Arc::new(AtomicBool::new(false));
    let q = p.clone();
    (NetLink::new(move || q.load(Ordering::SeqCst)), p)
}
fn all(l: &NetLink) -> ConnPage {
    l.page(0)
}
fn rows_of(l: &NetLink, pid: u32) -> Vec<ConnView> {
    all(l).rows.into_iter().filter(|r| r.pid == pid).collect()
}
// 가장 최근 합계(같은 열쇠는 rev가 큰 것)만 — 창이 합치는 방식과 같게 listed·경로·이름으로 묶음
fn progs(l: &NetLink) -> Vec<ProgView> {
    let mut m: BTreeMap<(bool, String, String), ProgView> = BTreeMap::new();
    for p in all(l).progs {
        let k = (p.listed, p.path.clone(), p.prog.clone());
        let newer = m.get(&k).map(|o| p.rev >= o.rev).unwrap_or(true);
        if newer {
            m.insert(k, p);
        }
    }
    m.into_values().collect()
}

// c1 P36: 이름 줄 꼴은 하나뿐 — 나머지는 버린 줄, 이벤트·상태 줄과 섞이지 않음, 판 줄 전이면 끊음
#[test]
fn c1_p36_proc_name_line_is_strict() {
    assert_eq!(classify(r#"{"proc_name":{"pid":7600,"name":"a.exe"}}"#), Msg::ProcName { pid: 7600, name: "a.exe".into() }, "긍정 전제: 바른 줄");
    assert_eq!(classify("{\"proc_name\":{\"pid\":7600,\"name\":\"a\\u202egnp.exe\"}}"), Msg::ProcName { pid: 7600, name: "a\u{202e}gnp.exe".into() }, "\\u 글자 그대로");
    for bad in [
        r#"{"proc_name":{"pid":7600,"name":"a.exe","x":1}}"#,
        r#"{"proc_name":{"pid":7600,"name":"a.exe"},"x":1}"#,
        r#"{"proc_name":{"pid":7600,"pid":7601,"name":"a.exe"}}"#,
        r#"{"proc_name":{"pid":7600,"name":"a.exe","name":"b.exe"}}"#,
        r#"{"proc_name":{"pid":0,"name":"a.exe"}}"#,
        r#"{"proc_name":{"pid":4,"name":"a.exe"}}"#,
        r#"{"proc_name":{"pid":"7600","name":"a.exe"}}"#,
        r#"{"proc_name":{"pid":-1,"name":"a.exe"}}"#,
        r#"{"proc_name":{"pid":4294967296,"name":"a.exe"}}"#,
        r#"{"proc_name":{"pid":7600,"name":""}}"#,
        r#"{"proc_name":{"pid":7600,"name":7}}"#,
        r#"{"proc_name":{"pid":7600,"name":["a.exe"]}}"#,
        r#"{"proc_name":{"pid":7600}}"#,
        r#"{"proc_name":{"pid":7600,"name":"a.exe"},"provider":"Microsoft-Windows-Kernel-Process"}"#,
    ] {
        assert_eq!(classify(bad), Msg::Bad, "버린 줄: {bad}");
    }
    // 이벤트 줄·상태 줄은 이름 줄로 읽히지 않음(반대도 — 위 마지막 사례)
    let e = r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":4,"data":{"ProcessID":"7600","ImageName":"a.exe"}}"#;
    assert_eq!(matches!(classify(e), Msg::Event(_)), true, "이벤트 줄은 이벤트");
    assert_eq!(classify(r#"{"lost":1,"unowned":2}"#), Msg::Status { lost: 1, unowned: 2 }, "상태 줄은 상태");
    // 판 줄 전 → 끊음, 판 줄 뒤 → 이름 단계
    let mut s = Session::new();
    assert_eq!(s.take(classify(r#"{"proc_name":{"pid":7600,"name":"a.exe"}}"#)), Step::Mismatch, "판 줄 전 이름 줄은 끊음");
    let mut s = Session::new();
    assert_eq!(s.take(classify(HELLO)), Step::Hello, "긍정 전제: 판 줄");
    assert_eq!(s.take(classify(r#"{"proc_name":{"pid":7600,"name":"a.exe"}}"#)), Step::ProcName { pid: 7600, name: "a.exe".into() }, "판 줄 뒤 이름 단계");
    assert_eq!(s.take(classify(r#"{"proc_name":{"pid":0,"name":"a.exe"}}"#)), Step::Drop, "나쁜 이름 줄은 버림");
}

// t1 D-P3: 이름 줄 뒤 연결 → prog=이름·listed·경로 빈 글자. 긍정 전제: KP 1 줄은 listed 아님
#[test]
fn t1_name_line_makes_a_listed_row() {
    let (l, _) = link();
    l.proc_name(7600, "a.exe".into());
    l.event(open(7600, 1));
    l.event(start(7700, r"\Device\HarddiskVolume9\Test\b.exe"));
    l.event(open(7700, 2));
    let a = rows_of(&l, 7600);
    let b = rows_of(&l, 7700);
    assert_eq!(a.len(), 1, "목록 줄 1개: {a:?}");
    assert_eq!((a[0].prog.as_str(), a[0].path.as_str(), a[0].listed), ("a.exe", "", true), "목록 줄: {:?}", a[0]);
    assert_eq!(b.len(), 1, "긍정 전제: 시작 기록 줄 1개");
    assert_eq!((b[0].prog.as_str(), b[0].listed), ("b.exe", false), "시작 기록 줄은 listed 아님: {:?}", b[0]);
    let ps = progs(&l);
    assert_eq!(ps.iter().any(|p| p.prog == "a.exe" && p.listed && p.path.is_empty()), true, "목록 합계 listed: {ps:?}");
    assert_eq!(ps.iter().any(|p| p.prog == "b.exe" && !p.listed), true, "긍정 전제: 시작 기록 합계 listed 아님: {ps:?}");
}

// t2 P5: 목록 → 연결 → DNS → KP 1(같은 이름) → 같은 연결은 한 줄, DNS 이름 그대로
#[test]
fn t2_p5_list_then_start_of_same_process_keeps_one_row_and_dns() {
    let (l, _) = link();
    l.proc_name(7600, "q.exe".into());
    l.event(dns(7600, 3, "example.test"));
    l.event(open(7600, 3));
    assert_eq!(rows_of(&l, 7600).len(), 1, "긍정 전제: 줄 1개");
    l.event(start(7600, r"\Device\HarddiskVolume9\Test\q.exe"));
    l.event(sent(7600, 3, 10));
    let r = rows_of(&l, 7600);
    assert_eq!(r.len(), 1, "같은 연결은 한 줄(세대 안 갈림): {r:?}");
    assert_eq!((r[0].sent.as_str(), r[0].peer.as_str()), ("10", "example.test:80"), "크기는 같은 줄에, DNS 이름 그대로: {:?}", r[0]);
    // 새 연결은 같은 세대 — DNS 기억이 남아 있음
    l.event(dns(7600, 4, "two.test"));
    l.event(open(7600, 4));
    let r = rows_of(&l, 7600);
    assert_eq!(r.len(), 2, "새 연결 줄: {r:?}");
    assert_eq!(r.iter().any(|x| x.path.ends_with(r"\q.exe") && !x.listed), true, "KP 1 뒤 새 줄은 경로 있음: {r:?}");
}

// t3 P6ⓑ: 목록 a → KP 2 → KP 1 b → 새 줄은 b(옛 이름 0)
#[test]
fn t3_p6b_stop_then_new_start_is_a_new_generation() {
    let (l, _) = link();
    l.proc_name(7600, "a.exe".into());
    l.event(open(7600, 1));
    l.event(stop(7600));
    l.event(start(7600, r"\Device\HarddiskVolume9\Test\b.exe"));
    l.event(open(7600, 1));
    let r = rows_of(&l, 7600);
    assert_eq!(r.len(), 2, "세대가 갈려 두 줄: {r:?}");
    assert_eq!(r.iter().filter(|x| x.prog == "b.exe" && !x.listed).count(), 1, "새 프로그램 줄은 b: {r:?}");
    assert_eq!(r.iter().filter(|x| x.prog == "a.exe" && x.listed).count(), 1, "긍정 전제: 옛 목록 줄: {r:?}");
}

// t4 P8: 이름이 System·(pid 1234)여도 진짜 System·시작 기록 없음 합계에 섞이지 않음
#[test]
fn t4_p8_fixed_display_names_do_not_mix_with_real_ones() {
    let (l, _) = link();
    l.event(open(4, 1));
    l.event(sent(4, 1, 100));
    l.event(open(1234, 2));
    l.event(sent(1234, 2, 50));
    let before = progs(&l);
    let sys = before.iter().find(|p| p.prog == "System" && !p.listed).map(|p| (p.conns.clone(), p.sent.clone()));
    let nopid = before.iter().find(|p| p.prog == "(pid 1234)" && !p.listed).map(|p| (p.conns.clone(), p.sent.clone()));
    assert_eq!(sys, Some(("1".to_string(), "100".to_string())), "긍정 전제: 진짜 System 합계: {before:?}");
    assert_eq!(nopid, Some(("1".to_string(), "50".to_string())), "긍정 전제: 시작 기록 없음 합계: {before:?}");
    l.proc_name(7600, "System".into());
    l.proc_name(7601, "(pid 1234)".into());
    l.event(open(7600, 3));
    l.event(sent(7600, 3, 7));
    l.event(open(7601, 4));
    l.event(sent(7601, 4, 9));
    let after = progs(&l);
    let get = |name: &str, listed: bool| after.iter().find(|p| p.prog == name && p.listed == listed).map(|p| (p.conns.clone(), p.sent.clone()));
    assert_eq!(get("System", false), sys, "진짜 System 합계 그대로: {after:?}");
    assert_eq!(get("(pid 1234)", false), nopid, "진짜 (pid 1234) 합계 그대로: {after:?}");
    assert_eq!(get("System", true), Some(("1".to_string(), "7".to_string())), "흉내 System은 목록 합계로 따로: {after:?}");
    assert_eq!(get("(pid 1234)", true), Some(("1".to_string(), "9".to_string())), "흉내 (pid 1234)는 목록 합계로 따로: {after:?}");
    let r = rows_of(&l, 7600);
    assert_eq!(r.iter().all(|x| x.listed), true, "흉내 줄은 listed: {r:?}");
}

// t5 P9: 같은 이름 두 PID는 목록 합계 하나, 경로 있는 같은 이름과 따로
#[test]
fn t5_p9_same_name_listed_merges_but_not_with_path() {
    let (l, _) = link();
    l.proc_name(7600, "chrome.exe".into());
    l.proc_name(7601, "chrome.exe".into());
    l.event(start(7700, r"\Device\HarddiskVolume9\Program Files\chrome.exe"));
    for (pid, n) in [(7600, 1), (7601, 2), (7700, 3)] {
        l.event(open(pid, n));
    }
    let ps: Vec<ProgView> = progs(&l).into_iter().filter(|p| p.prog == "chrome.exe").collect();
    assert_eq!(ps.len(), 2, "목록 합계 하나 + 경로 합계 하나: {ps:?}");
    assert_eq!(ps.iter().any(|p| p.listed && p.conns == "2"), true, "목록 두 PID는 한 합계: {ps:?}");
    assert_eq!(ps.iter().any(|p| !p.listed && p.conns == "1" && p.path.ends_with(r"\chrome.exe")), true, "경로 있는 줄은 따로: {ps:?}");
}

// t6 P10·P11: 글자 그대로(숨은 문자·키릴·앞뒤 공백·&amp;·ADS 콜론·U+FFFD), 공백이 다르면 다른 prog
#[test]
fn t6_p10_p11_names_are_kept_as_given() {
    let (l, _) = link();
    let names = ["a\u{202e}gnp.exe", "chr\u{200b}ome.exe", "\u{441}hrome.exe", " lead and trail .exe ", "lead and trail .exe", "a&amp;b';x.exe", "host.txt:evil.exe", "bad\u{fffd}.exe"];
    for (i, n) in names.iter().enumerate() {
        let pid = 7600 + i as u32;
        l.proc_name(pid, n.to_string());
        l.event(open(pid, i as u32 + 1));
    }
    for (i, n) in names.iter().enumerate() {
        let r = rows_of(&l, 7600 + i as u32);
        assert_eq!(r.len(), 1, "줄 1개: {n:?}");
        assert_eq!((r[0].prog.as_str(), r[0].listed), (*n, true), "이름 그대로: {n:?}");
    }
    assert_ne!(rows_of(&l, 7603)[0].prog, rows_of(&l, 7604)[0].prog, "앞뒤 공백이 다르면 다른 이름");
}

// t7 P13: 1024자 넘는 이름은 "…" + 끝 1023자(확장자 남음)
#[test]
fn t7_p13_long_name_is_capped_keeping_the_end() {
    let (l, _) = link();
    let long = format!("{}.exe", "a".repeat(1996));
    l.proc_name(7600, long.clone());
    l.event(open(7600, 1));
    let r = rows_of(&l, 7600);
    assert_eq!(r.len(), 1, "긍정 전제: 줄 1개");
    let p = &r[0].prog;
    assert_eq!(p.chars().count(), 1024, "1024자: {}", p.chars().count());
    assert_eq!(p.starts_with('…') && p.ends_with("a.exe"), true, "앞 자르고 끝 남김: {}…", p.chars().take(8).collect::<String>());
    // 상한 안이면 그대로
    l.proc_name(7601, "short.exe".into());
    l.event(open(7601, 2));
    assert_eq!(rows_of(&l, 7601)[0].prog, "short.exe", "짧은 이름 그대로");
}

// t8 P17: 같은 이름 다시 → rev·DNS 그대로 / 다른 이름 → 새 줄·DNS 지움
#[test]
fn t8_p17_repeated_list_same_name_changes_nothing_other_name_is_new_generation() {
    let (l, _) = link();
    l.proc_name(7600, "a.exe".into());
    l.event(dns(7600, 1, "keep.test"));
    l.event(open(7600, 1));
    let rev0 = rows_of(&l, 7600)[0].rev;
    l.proc_name(7600, "a.exe".into());
    l.event(open(7600, 1));
    l.event(open(7600, 2));
    let r = rows_of(&l, 7600);
    assert_eq!(r.len(), 2, "같은 이름 다시: 같은 연결은 그대로, 새 연결만 새 줄: {r:?}");
    assert_eq!(r.iter().find(|x| x.peer == "keep.test:80").map(|x| x.rev), Some(rev0), "기존 줄 rev·DNS 그대로: {r:?}");
    // 놓친 사이 PID 재사용 — 다른 이름
    l.event(dns(7600, 3, "old.test"));
    l.proc_name(7600, "b.exe".into());
    l.event(open(7600, 1));
    l.event(open(7600, 3));
    let r = rows_of(&l, 7600);
    let b: Vec<&ConnView> = r.iter().filter(|x| x.prog == "b.exe").collect();
    assert_eq!(b.len(), 2, "다른 이름은 새 세대 — 같은 상대도 새 줄: {r:?}");
    assert_eq!(b.iter().all(|x| x.listed && !x.peer.contains("old.test") && !x.peer.contains("keep.test")), true, "새 세대는 옛 DNS 0: {b:?}");
}

// t9 P18: 시작 기록(경로)이 있는 PID에 같은 이름 → 경로 그대로 / 다른 이름 → 새 세대 목록 줄
#[test]
fn t9_p18_name_after_start_record() {
    let (l, _) = link();
    l.event(start(7600, r"\Device\HarddiskVolume9\Test\a.exe"));
    l.event(open(7600, 1));
    l.proc_name(7600, "a.exe".into());
    l.event(open(7600, 2));
    let r = rows_of(&l, 7600);
    assert_eq!(r.len(), 2, "긍정 전제: 두 연결 두 줄: {r:?}");
    assert_eq!(r.iter().all(|x| x.path.ends_with(r"\a.exe") && !x.listed), true, "같은 이름은 경로를 덮지 않음: {r:?}");
    l.proc_name(7600, "z.exe".into());
    l.event(open(7600, 3));
    let z: Vec<ConnView> = rows_of(&l, 7600).into_iter().filter(|x| x.prog == "z.exe").collect();
    assert_eq!(z.len(), 1, "다른 이름은 새 세대 줄: {z:?}");
    assert_eq!((z[0].path.as_str(), z[0].listed), ("", true), "새 세대 목록 줄: {:?}", z[0]);
}

// t10 P19: (pid N) 줄 뒤 이름 → 옛 줄 그대로, 새 줄 이름, 합계 보냄 합 = 줄 보냄 합
#[test]
fn t10_p19_existing_pid_row_stays_and_sums_match() {
    let (l, _) = link();
    l.event(open(7600, 1));
    l.event(sent(7600, 1, 30));
    let old = rows_of(&l, 7600);
    assert_eq!(old.len(), 1, "긍정 전제: (pid) 줄");
    assert_eq!(old[0].prog, "(pid 7600)", "긍정 전제: 이름 모름");
    l.proc_name(7600, "late.exe".into());
    l.event(sent(7600, 1, 5));
    l.event(open(7600, 2));
    l.event(sent(7600, 2, 11));
    let r = rows_of(&l, 7600);
    let o = r.iter().find(|x| x.id == old[0].id).cloned();
    assert_eq!(o.as_ref().map(|x| (x.prog.as_str(), x.listed)), Some(("(pid 7600)", false)), "옛 줄의 이름 그대로: {r:?}");
    assert_eq!(r.iter().filter(|x| x.prog == "late.exe" && x.listed).count() >= 1, true, "새 줄은 이름: {r:?}");
    let row_sum: u64 = all(&l).rows.iter().map(|x| x.sent.parse::<u64>().unwrap_or(0)).sum();
    let prog_sum: u64 = progs(&l).iter().map(|p| p.sent.parse::<u64>().unwrap_or(0)).sum();
    assert_eq!(row_sum, 46, "긍정 전제: 줄 보냄 합 30+5+11");
    assert_eq!(prog_sum, row_sum, "합계 보냄 합 = 줄 보냄 합(두 번 세기 0)");
}

// t11 P22·D-P8: 멈춤 중 이름 → 기존 줄 prog·peer·rev 그대로, 재개 뒤 새 줄에 이름
#[test]
fn t11_p22_pause_keeps_existing_rows() {
    let (l, paused) = link();
    l.event(dns(7600, 1, "p.test"));
    l.event(open(7600, 1));
    let before = rows_of(&l, 7600);
    paused.store(true, Ordering::SeqCst);
    l.proc_name(7600, "named.exe".into());
    l.event(open(7600, 2));
    let during = rows_of(&l, 7600);
    assert_eq!(during.len(), 1, "멈춤 중 새 줄 0: {during:?}");
    assert_eq!((during[0].prog.as_str(), during[0].peer.as_str(), during[0].rev), (before[0].prog.as_str(), before[0].peer.as_str(), before[0].rev), "멈춤 중 기존 줄 그대로");
    paused.store(false, Ordering::SeqCst);
    l.event(open(7600, 2));
    let after = rows_of(&l, 7600);
    assert_eq!(after.iter().any(|x| x.prog == "named.exe" && x.listed), true, "재개 뒤 새 줄에 이름(긍정 전제): {after:?}");
}

// t12 창 칸: 줄·합계 JSON에 listed 참거짓
#[test]
fn t12_view_has_listed_flag() {
    let (l, _) = link();
    l.proc_name(7600, "a.exe".into());
    l.event(open(7600, 1));
    l.event(start(7700, r"\Device\HarddiskVolume9\Test\b.exe"));
    l.event(open(7700, 2));
    let p = all(&l);
    let v = serde_json::to_value(&p).unwrap_or_default();
    let rows = v["rows"].as_array().cloned().unwrap_or_default();
    let flag = |pid: u64| rows.iter().find(|r| r["pid"].as_u64() == Some(pid)).map(|r| r["listed"].clone());
    assert_eq!(flag(7600), Some(serde_json::Value::Bool(true)), "목록 줄 listed=true: {v}");
    assert_eq!(flag(7700), Some(serde_json::Value::Bool(false)), "시작 기록 줄 listed=false: {v}");
    let progs = v["progs"].as_array().cloned().unwrap_or_default();
    assert_eq!(progs.iter().any(|g| g["prog"] == "a.exe" && g["listed"] == true), true, "합계 listed=true: {v}");
    assert_eq!(progs.iter().any(|g| g["prog"] == "b.exe" && g["listed"] == false), true, "합계 listed=false: {v}");
    assert_eq!(LISTED_TEXT.is_empty(), false, "창 문구 상수(화면 시험에서 씀)");
}
