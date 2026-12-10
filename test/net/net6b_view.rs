// [NET-6b] 새 동작: 창에 보내는 프록시 중계 표시와 프로그램 합계(docs/ai/net6-cases.md V5·V12·V21, 결정 D-V2·D-V7)
// - V21·D-V2: 중계 표시(relay)는 줄 PID = 앱 자신의 PID일 때만. 이름·경로가 같아도 다른 PID면 false
// - V12·D-V7: 폭주로 줄이 밀려나도 프로그램 합계(progs)로 보임. 합계는 바뀐 것만 다시 옴
// - V5: 합계도 한 몫 500줄·4MiB 안에서 나눠 오고, 이어 받으면 모두 옴
// 이 시험 프로세스가 NetLink를 가진 "앱"이다 — 자기 PID는 std::process::id().
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::{BTreeMap, HashMap};

use sumun::core::net_client_win::Sink;
use sumun::core::net_link::{ConnPage, NetLink, PAGE_BYTES, PAGE_ROWS};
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
// IPv4 Kernel-Network(id 12 TCP 열림·10 TCP 보냄·42 UDP 보냄). 줄은 (pid, 상대 주소, 원본 포트)로 나뉜다
fn kn(id: u32, pid: u32, n: u32, size: &str) -> RawEvent {
    let a = if n < 250 { [192, 0, 2, (n + 1) as u8] } else { [198, 51, 100, (1 + n % 250) as u8] };
    let addr = u32::from_le_bytes(a).to_string();
    let sport = 20000 + (n / 250) as u16;
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, id, &[("PID", pid.to_string()), ("size", size.into()), ("daddr", addr), ("dport", be(80)), ("sport", be(sport))])
}

fn link() -> NetLink {
    NetLink::new(|| false)
}

// after부터 빈 몫이 올 때까지 이어 받는다(최대 2,000번)
fn drain(l: &NetLink, mut after: u64) -> (Vec<ConnPage>, u64) {
    let mut pages = Vec::new();
    for _ in 0..2000 {
        let p = l.page(after);
        if p.rows.is_empty() {
            break;
        }
        after = p.rows.iter().map(|r| r.rev).max().unwrap_or(after);
        pages.push(p);
    }
    (pages, after)
}

// 받은 합계를 (prog, path)마다 rev가 가장 큰 것으로 모은다 → (conns, sent, recv)
fn progs_of(pages: &[ConnPage]) -> HashMap<(String, String), (u64, String, String, String)> {
    let mut m: HashMap<(String, String), (u64, String, String, String)> = HashMap::new();
    for p in pages {
        for g in &p.progs {
            let k = (g.prog.clone(), g.path.clone());
            if m.get(&k).map(|v| v.0 < g.rev).unwrap_or(true) {
                m.insert(k, (g.rev, g.conns.clone(), g.sent.clone(), g.recv.clone()));
            }
        }
    }
    m
}

// V21·D-V2: 중계 표시는 앱 자신의 PID 줄에만 — 이름이 같은 다른 PID(%TEMP%의 sumun.exe)에는 없음
#[test]
fn v21_relay_only_on_own_pid() {
    let own = std::process::id();
    let other = if own == 9500 { 9501 } else { 9500 };
    let l = link();
    l.event(start(own, r"\Device\HarddiskVolume3\Program Files\sumun\sumun.exe"));
    l.event(kn(12, own, 0, "0"));
    l.event(start(other, r"\Device\HarddiskVolume3\Users\me\AppData\Local\Temp\sumun.exe"));
    l.event(kn(12, other, 1, "0"));
    // 시작 기록 없는 다른 PID도 표시 없음
    l.event(kn(12, other + 7, 2, "0"));
    let rows = l.page(0).rows;
    let mine = rows.iter().find(|r| r.pid == own);
    let fake = rows.iter().find(|r| r.pid == other);
    assert_eq!(
        (mine.map(|r| r.prog.as_str()), fake.map(|r| r.prog.as_str())),
        (Some("sumun.exe"), Some("sumun.exe")),
        "긍정 전제: 두 줄 모두 이름 sumun.exe"
    );
    assert_eq!(mine.map(|r| r.relay), Some(true), "앱 자신의 PID 줄은 중계 표시");
    assert_eq!(fake.map(|r| r.relay), Some(false), "이름만 같은 다른 PID 줄은 표시 없음");
    assert_eq!(rows.iter().filter(|r| r.relay).count(), 1, "중계 표시는 한 줄만: {:?}", rows.iter().map(|r| (r.pid, r.relay)).collect::<Vec<_>>());
}

// V12·D-V7: y.exe 연결 1개 뒤 x.exe가 UDP 10,050곳 — y.exe 줄은 밀려나도 합계(연결 1)로 보이고, x.exe 합계는 연결 10,050
#[test]
fn v12_program_totals_survive_flood() {
    let l = link();
    l.event(start(9600, r"\Device\HarddiskVolume9\Test\y.exe"));
    l.event(kn(12, 9600, 0, "0"));
    l.event(kn(10, 9600, 0, "10"));
    l.event(start(9601, r"\Device\HarddiskVolume9\Test\x.exe"));
    for i in 1..=10_050u32 {
        l.event(kn(42, 9601, i, "3"));
    }
    let (pages, _) = drain(&l, 0);
    let rows: Vec<u32> = pages.iter().flat_map(|p| p.rows.iter().map(|r| r.pid)).collect();
    assert_eq!((rows.len(), rows.contains(&9600)), (10_000, false), "긍정 전제: 줄은 1만 개이고 y.exe 줄은 밀려남");
    let m = progs_of(&pages);
    let y = m.get(&("y.exe".to_string(), r"\Device\HarddiskVolume9\Test\y.exe".to_string()));
    let x = m.get(&("x.exe".to_string(), r"\Device\HarddiskVolume9\Test\x.exe".to_string()));
    assert_eq!(y.map(|v| (v.1.as_str(), v.2.as_str(), v.3.as_str())), Some(("1", "10", "0")), "y.exe 합계: 연결 1·보냄 10");
    assert_eq!(x.map(|v| (v.1.as_str(), v.2.as_str())), Some(("10050", "30150")), "x.exe 합계: 연결 10,050·보냄 30,150");
}

// V12·V26·D-V7: 합계는 바뀐 것만 다시 온다 — x.exe 줄 크기가 바뀌면 x.exe 합계만, y.exe 합계는 다시 오지 않음
#[test]
fn v12_program_totals_follow_changes() {
    let l = link();
    l.event(start(9700, r"\Device\HarddiskVolume9\Test\y.exe"));
    l.event(kn(12, 9700, 0, "0"));
    l.event(start(9701, r"\Device\HarddiskVolume9\Test\x.exe"));
    l.event(kn(12, 9701, 1, "0"));
    let (pages, after) = drain(&l, 0);
    assert_eq!(progs_of(&pages).len(), 2, "처음에는 두 합계 모두");
    l.event(kn(10, 9701, 1, "40"));
    let p = l.page(after);
    assert_eq!(p.rows.len(), 1, "긍정 전제: 바뀐 줄 1개");
    let names: Vec<(&str, &str)> = p.progs.iter().map(|g| (g.prog.as_str(), g.sent.as_str())).collect();
    assert_eq!(names, [("x.exe", "40")], "바뀐 x.exe 합계만(보냄 40)");
}

// V5·D-V7: 긴 경로(숨은 문자로 채움)의 프로그램 1,000개 — 합계도 한 몫 500줄·4MiB 안에서 나뉘어 오고, 끝까지 받으면 1,000개 모두
#[test]
fn v5_program_totals_paged_within_limits() {
    let l = link();
    let fill = "\u{0}".repeat(990);
    for i in 0..1000u32 {
        let pid = 20_000 + i;
        l.event(start(pid, &format!(r"\D\{fill}{i:04}.exe")));
        l.event(kn(12, pid, i, "0"));
    }
    let (pages, _) = drain(&l, 0);
    for (n, p) in pages.iter().enumerate() {
        let bytes = serde_json::to_string(p).map(|s| s.len()).unwrap_or(usize::MAX);
        assert_eq!(p.rows.len() <= PAGE_ROWS && bytes <= PAGE_BYTES, true, "{n}번째 몫: 줄 {}·{} 바이트", p.rows.len(), bytes);
    }
    let rows: usize = pages.iter().map(|p| p.rows.len()).sum();
    assert_eq!(rows, 1000, "긍정 전제: 줄 1,000개 모두");
    let m = progs_of(&pages);
    assert_eq!(m.len(), 1000, "합계 1,000개 모두(받은 몫 {}개)", pages.len());
    assert_eq!(m.values().all(|v| v.1 == "1"), true, "합계마다 연결 1");
    // 긍정 전제: 이 입력은 한 몫에 다 들어가지 않는다(바이트 상한이 실제로 걸림)
    assert_eq!(pages.len() >= 2, true, "여러 몫: {}", pages.len());
}

// 상태 숫자는 합계와 상관없이 그대로(Sink를 함께 쓰는지 확인 — 긍정 전제 몫)
#[test]
fn v12_counts_unchanged_with_totals() {
    let l = link();
    l.event(start(9800, r"\Device\HarddiskVolume9\Test\z.exe"));
    l.event(kn(12, 9800, 0, "0"));
    Sink::status(&l, 2, 1);
    let p = l.page(0);
    assert_eq!((p.lost, p.unowned, p.rows.len()), (2, 1, 1), "긍정 전제: 숫자 칸·줄");
    assert_eq!(p.progs.iter().map(|g| (g.prog.as_str(), g.conns.as_str())).collect::<Vec<_>>(), [("z.exe", "1")], "합계 z.exe 연결 1");
}
