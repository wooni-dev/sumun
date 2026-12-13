// [NET-8] 먼저 돌던 프로그램 이름 — 수집기 쪽: 프로세스 목록의 ImageName을 바이트 조각으로만 읽고(P14·P15),
// 글자 규칙(D-Y1 — P11·P12·P13), 판정한 PID만 판정 주인에게 이름(D-Y2 — P1·P2·P3·P6·P21), 판정 뒤에야(P4), 상한(D-P11·D-P12 — P16),
// 놓친 뒤 다시(P17), 이름 줄 꼴(D-P1 (가) — P10·P11), 실제 OS 목록(E878 [탐색]).
// 사례 docs/ai/net8-cases.md. "없다" 단언 앞에 긍정 전제(O30). 시각은 ETW 머리와 같은 100ns 단위 숫자(SEC = 1초).
use std::collections::BTreeMap;
use sumun::core::collector::proc_name_line;
use sumun::core::netconn::RawEvent;
use sumun::core::owner::{ProcFact, ServiceFact, SessionFact, Tracker, MAX_SNAPSHOT_NAMES, MAX_SNAPSHOT_NAME_BYTES};
use sumun::core::owner_win::{parse_procs_named, proc_snapshot_named};
use sumun::core::route::Owner;

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";
const A: &str = "S-1-5-21-1000000001-1000000002-1000000003-1001";
const SEC: i64 = 10_000_000;
/// 가짜 칸 머리 크기(실제 SYSTEM_PROCESS_INFORMATION 칸 머리 안의 쓰는 자리 +0~+104를 덮음)
const HEAD: usize = 128;

fn ev(provider: &str, id: u32, header_pid: u32, pairs: &[(&str, &str)]) -> RawEvent {
    let data: BTreeMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    RawEvent { provider: provider.to_string(), id, header_pid, data }
}
fn net(pid: u32) -> RawEvent {
    let p = pid.to_string();
    ev(KN, 10, 4, &[("PID", &p), ("size", "1"), ("daddr", "192.0.2.77"), ("dport", "9")])
}
fn start(pid: u32, session: &str) -> RawEvent {
    let p = pid.to_string();
    ev(KP, 1, 4, &[("ProcessID", &p), ("ImageName", r"\Device\HarddiskVolume9\Users\a\started.exe"), ("ParentProcessID", "4"), ("SessionID", session)])
}
fn acct(s: &str) -> Owner {
    Owner::Account(s.to_string())
}
fn sess(id: u32, logon: i64, sid: Option<&str>) -> SessionFact {
    SessionFact { id, logon, sid: sid.map(|s| (s.to_string(), 1)) }
}
fn pf(pid: u32, session: u32, create: i64) -> ProcFact {
    ProcFact { pid, session, create }
}
fn named(pid: u32, session: u32, create: i64, name: &str) -> (ProcFact, Option<String>) {
    (pf(pid, session, create), Some(name.to_string()))
}
fn sorted(mut v: Vec<(u32, String, Owner)>) -> Vec<(u32, String, Owner)> {
    v.sort_by_key(|x| x.0);
    v
}

/// 가짜 칸의 이름 칸
enum Name {
    /// 이 칸 안(머리 뒤)에 둔 UTF-16 단위 — 포인터 = base + 칸 자리 + HEAD
    Units(Vec<u16>),
    /// 그대로 쓰는 UNICODE_STRING(Length, MaximumLength, Buffer). 이름 바이트는 두지 않음
    Raw { len: u16, max: u16, ptr: u64 },
    /// 이 칸 머리 안 자리 at(+104~+127은 비어 있음)을 가리키는 UNICODE_STRING
    Own { len: u16, max: u16, at: usize },
    /// 앞 칸 k번째의 이름 바이트를 가리킴(다른 칸)
    OtherEntry(usize),
}
struct E {
    pid: u64,
    session: u32,
    create: i64,
    name: Name,
}
fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// 가짜 SYSTEM_PROCESS_INFORMATION 목록(64비트 자리: 다음 +0, 생성 +32, 이름 Length +56·Max +58·Buffer +64, PID +80, 세션 +100)
fn build(entries: &[E], base: u64) -> Vec<u8> {
    let mut offs = Vec::new();
    let mut off = 0usize;
    for e in entries {
        offs.push(off);
        let extra = match &e.name {
            Name::Units(u) => u.len() * 2,
            _ => 0,
        };
        off += (HEAD + extra).next_multiple_of(8);
    }
    let mut b = vec![0u8; off];
    for (i, e) in entries.iter().enumerate() {
        let o = offs[i];
        let next = if i + 1 < entries.len() { (offs[i + 1] - o) as u32 } else { 0 };
        b[o..o + 4].copy_from_slice(&next.to_le_bytes());
        b[o + 32..o + 40].copy_from_slice(&e.create.to_le_bytes());
        b[o + 80..o + 88].copy_from_slice(&e.pid.to_le_bytes());
        b[o + 100..o + 104].copy_from_slice(&e.session.to_le_bytes());
        let (len, max, ptr) = match &e.name {
            Name::Units(u) => {
                for (k, w) in u.iter().enumerate() {
                    b[o + HEAD + k * 2..o + HEAD + k * 2 + 2].copy_from_slice(&w.to_le_bytes());
                }
                ((u.len() * 2) as u16, (u.len() * 2 + 2) as u16, base + (o + HEAD) as u64)
            }
            Name::Raw { len, max, ptr } => (*len, *max, *ptr),
            Name::Own { len, max, at } => (*len, *max, base + (o + at) as u64),
            Name::OtherEntry(k) => {
                let n = match &entries[*k].name {
                    Name::Units(u) => u.len() * 2,
                    _ => 0,
                };
                (n as u16, (n + 2) as u16, base + (offs[*k] + HEAD) as u64)
            }
        };
        b[o + 56..o + 58].copy_from_slice(&len.to_le_bytes());
        b[o + 58..o + 60].copy_from_slice(&max.to_le_bytes());
        b[o + 64..o + 72].copy_from_slice(&ptr.to_le_bytes());
    }
    b
}

fn facts(v: &[(ProcFact, Option<String>)]) -> Vec<(u32, u32, i64)> {
    v.iter().map(|(f, _)| (f.pid, f.session, f.create)).collect()
}
fn names_of(v: &[(ProcFact, Option<String>)]) -> Vec<Option<String>> {
    v.iter().map(|(_, n)| n.clone()).collect()
}

// P14·P15: 이름 칸이 틀려도 그 칸 이름만 None, PID·세션·생성 시각과 다른 칸은 그대로. 버퍼 시작 주소는 가짜 값(역참조하면 죽음)
#[test]
fn n1_name_bounds_only_drop_the_name() {
    for base in [0x1000u64, 0x7fff_0000_0000u64] {
        let es = vec![
            E { pid: 1001, session: 3, create: 11, name: Name::Units(units("plain.exe")) },
            E { pid: 1002, session: 3, create: 12, name: Name::Raw { len: 10, max: 12, ptr: base + 1_000_000 } },
            E { pid: 1003, session: 3, create: 13, name: Name::Raw { len: 10, max: 12, ptr: 0x10 } },
            E { pid: 1004, session: 3, create: 14, name: Name::Raw { len: 10, max: 12, ptr: u64::MAX - 3 } },
            E { pid: 1005, session: 3, create: 15, name: Name::Own { len: 9, max: 12, at: 104 } },
            E { pid: 1006, session: 3, create: 16, name: Name::Own { len: 12, max: 10, at: 104 } },
            E { pid: 1007, session: 3, create: 17, name: Name::Raw { len: 10, max: 12, ptr: 0 } },
            E { pid: 1008, session: 3, create: 18, name: Name::Own { len: 0, max: 12, at: 104 } },
            E { pid: 1009, session: 3, create: 19, name: Name::OtherEntry(0) },
            E { pid: 1010, session: 3, create: 20, name: Name::Units(units("ok2.exe")) },
            E { pid: 1011, session: 0, create: 21, name: Name::Units(units("last.exe")) },
        ];
        let mut b = build(&es, base);
        // 마지막 칸의 이름 끝 4바이트를 잘라 냄(머리는 남음)
        let cut = b.len() - ((HEAD + 16).next_multiple_of(8) - HEAD - 16) - 4;
        b.truncate(cut);
        let got = parse_procs_named(&b, base);
        assert_eq!(
            facts(&got),
            (0..11).map(|i| (1001 + i as u32, if i == 10 { 0 } else { 3 }, 11 + i as i64)).collect::<Vec<_>>(),
            "PID·세션·생성 시각은 모든 칸에서 그대로(base {base:#x})"
        );
        let n = names_of(&got);
        assert_eq!(n[0].as_deref(), Some("plain.exe"), "긍정 전제: 정상 칸 이름(base {base:#x})");
        assert_eq!(n[9].as_deref(), Some("ok2.exe"), "긍정 전제: 틀린 칸들 뒤의 정상 칸(base {base:#x})");
        for (i, what) in [(1, "버퍼 밖"), (2, "버퍼 앞"), (3, "넘침"), (4, "홀수 Length"), (5, "Length > Max"), (6, "포인터 0"), (7, "Length 0"), (8, "다른 칸 이름"), (10, "잘린 마지막 칸")] {
            assert_eq!(n[i], None, "{what} → 이름 없음(base {base:#x}): {n:?}");
        }
    }
}

// P11·P12·P13: 첫 NUL에서 자름, 짝 없는 서로게이트 → U+FFFD, 260자 넘으면 "…" + 끝 259자, 다른 제어 문자는 그대로
#[test]
fn n2_name_text_rules() {
    let base = 0x1000u64;
    let long: String = (0..296).map(|i| char::from(b'a' + (i % 26) as u8)).collect::<String>() + ".exe";
    let exact: String = "b".repeat(256) + ".exe";
    let es = vec![
        E { pid: 2001, session: 3, create: 1, name: Name::Units(units("ab\0cd.exe")) },
        E { pid: 2002, session: 3, create: 1, name: Name::Units(vec![0x61, 0xD800, 0x62, 0x2e, 0x65, 0x78, 0x65]) },
        E { pid: 2003, session: 3, create: 1, name: Name::Units(units(&long)) },
        E { pid: 2004, session: 3, create: 1, name: Name::Units(units(&exact)) },
        E { pid: 2005, session: 3, create: 1, name: Name::Units(units("a\u{1b}b\u{2028}\n.exe")) },
        E { pid: 2006, session: 3, create: 1, name: Name::Units(units("\0hidden.exe")) },
    ];
    let got = names_of(&parse_procs_named(&build(&es, base), base));
    assert_eq!(got[0].as_deref(), Some("ab"), "첫 NUL에서 자름");
    assert_eq!(got[1].as_deref(), Some("a\u{FFFD}b.exe"), "짝 없는 서로게이트 → U+FFFD");
    let want: String = std::iter::once('…').chain(long.chars().skip(long.chars().count() - 259)).collect();
    assert_eq!(got[2].as_deref(), Some(want.as_str()), "긴 이름 → … + 끝 259자");
    assert_eq!(got[2].as_ref().map(|s| s.chars().count()), Some(260), "긴 이름은 260자");
    assert_eq!(got[3].as_deref(), Some(exact.as_str()), "260자는 그대로");
    assert_eq!(got[4].as_deref(), Some("a\u{1b}b\u{2028}\n.exe"), "NUL 밖 제어 문자는 그대로(보낼 때 이스케이프)");
    assert_eq!(got[5], None, "NUL로 시작 → 빈 이름 → 없음");
}

fn tracker_with_sessions() -> Tracker {
    let mut t = Tracker::new();
    t.sessions(100, vec![sess(2, 0, None), sess(3, 0, Some(A))]);
    t
}

// P1·P2·P3·P21: 판정한 PID만 판정 주인에게. 사용자 없는 세션·서비스 표에 없는 세션 0·PID 0·4·"System" 이름 흉내 → 0
#[test]
fn n3_names_only_to_the_decided_owner() {
    let mut t = tracker_with_sessions();
    t.services(
        100 + SEC * 2,
        vec![ServiceFact { pid: 3005, name: "Svc".to_string(), kind: 0x20, start: Some(r"NT AUTHORITY\LocalService".to_string()) }],
    );
    let before = t.unknown();
    t.snapshot_named(
        10,
        vec![
            named(3001, 3, 5, "brw.exe"),
            named(3002, 2, 5, "nouser.exe"),
            named(3003, 0, 5, "svc0.exe"),
            named(140, 0, 5, "System"),
            named(0, 0, 0, "Idle"),
            named(4, 0, 0, "System"),
            named(3005, 0, 5, "svcsys.exe"),
            (pf(3006, 3, 5), None),
        ],
    );
    let got = sorted(t.take_names());
    assert_eq!(got, vec![(3001, "brw.exe".to_string(), acct(A)), (3005, "svcsys.exe".to_string(), Owner::System)], "판정 주인에게만");
    assert!(t.take_names().is_empty(), "한 번 꺼내면 비움");
    assert_eq!(t.unknown(), before, "이름은 계정 모름에 세지 않음(D-P12)");
}

// P4(수집기 몫): 세션 표가 오기 전에는 이름 0, 오면 그 PID 이름과 묶여 있던 연결 줄이 함께 나옴
#[test]
fn n4_names_come_when_decided() {
    let mut t = Tracker::new();
    t.snapshot_named(10, vec![named(3101, 3, 5, "late.exe")]);
    assert!(t.event(net(3101), 20).is_empty(), "판정 전 연결 줄은 묶임");
    assert!(t.take_names().is_empty(), "판정 전 이름 0");
    let out = t.sessions(100, vec![sess(3, 0, Some(A))]);
    assert_eq!(out.len(), 1, "긍정 전제: 묶였던 연결 줄이 나옴: {out:?}");
    assert_eq!(sorted(t.take_names()), vec![(3101, "late.exe".to_string(), acct(A))], "판정 뒤 이름");
}

// P16·D-P11·D-P12: 5,000개 × 키릴 250자 → 줄 수 ≤ 4,096, 파이프 꼴 바이트 합 ≤ 1MiB, 넘친 몫은 names_dropped, 계정 모름 그대로
#[test]
fn n5_name_caps() {
    let mut t = tracker_with_sessions();
    let before = t.unknown();
    let name: String = "ж".repeat(246) + ".exe";
    let list: Vec<_> = (0..5_000u32).map(|i| named(10_000 + i * 4, 3, 5, &name)).collect();
    t.snapshot_named(10, list);
    let got = t.take_names();
    assert!(!got.is_empty(), "긍정 전제: 이름이 나옴");
    assert!(got.len() <= MAX_SNAPSHOT_NAMES, "줄 수 상한: {}", got.len());
    let bytes: usize = got.iter().map(|(p, n, _)| proc_name_line(*p, n).map(|l| l.len() + 1).unwrap_or(0)).sum();
    assert!(bytes > 0, "긍정 전제: 이름 줄을 만듦");
    assert!(bytes <= MAX_SNAPSHOT_NAME_BYTES, "바이트 합 상한: {bytes}");
    assert_eq!(t.names_dropped(), 5_000 - got.len() as u64, "넘친 몫을 셈");
    assert_eq!(t.unknown(), before, "넘친 이름은 계정 모름에 세지 않음(D-P12)");
}

// P17(수집기 몫): 놓친 뒤 다시 받은 목록은 이름을 다시 보내고, 상한도 새로 셈
#[test]
fn n6_names_again_after_lost() {
    let mut t = tracker_with_sessions();
    t.snapshot_named(10, vec![named(3201, 3, 5, "again.exe")]);
    assert_eq!(t.take_names().len(), 1, "긍정 전제: 처음 목록 이름");
    t.lost();
    assert!(t.wants(20).snapshot, "놓친 뒤 목록 다시 요청");
    t.snapshot_named(30, vec![named(3201, 3, 5, "again.exe")]);
    assert_eq!(sorted(t.take_names()), vec![(3201, "again.exe".to_string(), acct(A))], "다시 받은 목록의 이름");
}

// P6(D-U2): 시작 이벤트로 이미 본 PID는 목록이 덮지 않으므로 이름 줄 0. 같은 목록의 다른 PID는 나옴(긍정 전제)
#[test]
fn n7_started_pid_gets_no_list_name() {
    let mut t = tracker_with_sessions();
    assert_eq!(t.event(start(3301, "3"), 50).len(), 1, "긍정 전제: 시작 이벤트가 A에게");
    t.snapshot_named(40, vec![named(3301, 3, 10, "old-a.exe"), named(3302, 3, 10, "other.exe")]);
    let got = sorted(t.take_names());
    assert_eq!(got, vec![(3302, "other.exe".to_string(), acct(A))], "시작 이벤트로 본 3301은 이름 줄 0");
}

// P10·P11·D-P1 (가): 이름 줄은 0x20~0x7E만·줄바꿈 0, 되읽은 pid·name이 그대로, 칸은 proc_name{pid,name}만. PID 0·4·빈 이름 → None
#[test]
fn n8_name_line_shape() {
    for name in ["a\u{202E}gnp.exe", "a\u{FFFD}b.exe", "a&amp;b';x.exe", "host.txt:evil.exe", "a\nb\"c\\.exe", "\u{441}hrome.exe", "plain.exe"] {
        let line = proc_name_line(1234, name);
        assert!(line.is_some(), "긍정 전제: 줄을 만듦 {name:?}");
        let line = line.unwrap_or_default();
        assert!(line.bytes().all(|b| (0x20..=0x7e).contains(&b)), "0x20~0x7E만: {line}");
        let v: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
        let top: Vec<&String> = v.as_object().map(|o| o.keys().collect()).unwrap_or_default();
        assert_eq!(top, vec!["proc_name"], "맨 위 칸: {line}");
        let mut inner: Vec<&String> = v["proc_name"].as_object().map(|o| o.keys().collect()).unwrap_or_default();
        inner.sort();
        assert_eq!(inner, vec!["name", "pid"], "안 칸: {line}");
        assert_eq!((v["proc_name"]["pid"].as_u64(), v["proc_name"]["name"].as_str()), (Some(1234), Some(name)), "되읽기: {line}");
    }
    assert_eq!(proc_name_line(0, "Idle"), None, "PID 0");
    assert_eq!(proc_name_line(4, "System"), None, "PID 4");
    assert_eq!(proc_name_line(1234, ""), None, "빈 이름");
}

// 실제 OS 목록(일반 권한): 이 시험 프로세스의 이름 = 실행 파일 이름. E878 [탐색] 통계는 eprintln
#[test]
fn n9_real_snapshot_has_names() {
    let list = proc_snapshot_named().unwrap_or_default();
    assert!(list.len() > 10, "긍정 전제: 목록이 옴({})", list.len());
    let me = std::process::id();
    let exe = std::env::current_exe().ok().and_then(|p| p.file_name().map(|s| s.to_string_lossy().to_string())).unwrap_or_default();
    let mine = list.iter().find(|(f, _)| f.pid == me).and_then(|(_, n)| n.clone());
    assert_eq!(mine.as_deref(), Some(exe.as_str()), "이 프로세스 이름");
    let with = list.iter().filter(|(_, n)| n.is_some()).count();
    let longest = list.iter().filter_map(|(_, n)| n.as_ref().map(|s| s.chars().count())).max().unwrap_or(0);
    eprintln!("E878 목록 {} · 이름 있음 {} · 최장 {}자", list.len(), with, longest);
}
