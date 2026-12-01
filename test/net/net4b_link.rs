// [NET-4b] 앱 쪽 수집기 보관 층(docs/ai/net4b-cases.md B10·B15·B16·B18·B20~B22·B24, 결정 D-B1·D-B3~D-B7)
// - 보관 층(NetLink): 시작 문구·고정 글자와 숫자만·놓친 수 누적(연결마다 마지막 값)·버린 수·멈춤 중 새 연결 줄 없음(이름·상태는 계속)·경로 1024자
// - 클라이언트(NET-4 코드 변경 — O28): 판정 통과 뒤 판 줄 전 닫힘 = 바쁨(D-B6), Sink 패닉은 격리하고 다시 붙음(D-B7)
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use sumun::core::collector::{raw_event_line, HELLO};
use sumun::core::net_client::{Facts, NetState, Service, Target};
use sumun::core::net_client_win::{server_pid, spawn, Os, PipeHandle, Sink};
use sumun::core::net_link::{NetLink, MAX_PATH_CHARS, START_TEXT};
use sumun::core::netconn::{Limits, RawEvent, Table};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Storage::FileSystem::{WriteFile, PIPE_ACCESS_DUPLEX};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";

fn ev(provider: &str, id: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid: 4, data }
}
fn start(pid: u32, image: &str) -> RawEvent {
    ev(KP, 1, &[("ProcessID", pid.to_string()), ("ImageName", image.to_string())])
}
// TCP 연결(IPv4 열림) — 상대 주소 마지막 바이트로 줄을 나눈다
fn conn(pid: u32, last: u8) -> RawEvent {
    let addr = u32::from_le_bytes([93, 184, 216, last]).to_string();
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, 12, &[("PID", pid.to_string()), ("size", "0".into()), ("daddr", addr), ("dport", be(443)), ("sport", be(50000))])
}

fn link() -> (NetLink, Arc<AtomicBool>) {
    let p = Arc::new(AtomicBool::new(false));
    let q = p.clone();
    (NetLink::new(move || q.load(Ordering::SeqCst)), p)
}

// ---- 보관 층 ----

#[test]
fn b15_start_text_then_fixed_state_text() {
    let (l, _) = link();
    assert!(l.status().starts_with(START_TEXT), "시작 문구: {}", l.status());
    assert_eq!(l.state(), None);
    Sink::state(&l, NetState::NoCollector);
    assert!(l.status().starts_with("수집기 없음"), "상태 문구: {}", l.status());
    assert_eq!(l.state(), Some(NetState::NoCollector));
    Sink::state(&l, NetState::Busy);
    assert!(l.status().starts_with("수집기 바쁨"), "{}", l.status());
    assert!(!l.status().contains("연결됨"));
}

#[test]
fn b10_status_has_only_fixed_words_and_numbers() {
    let (l, _) = link();
    Sink::state(&l, NetState::Connected);
    Sink::status(&l, u64::MAX, 12345);
    Sink::dropped(&l, u64::MAX);
    let fixed = ["연결됨", "수집기 없음", "수집기 확인 실패", "수집기 판이 다름", "수집기 시작 못함", "수집기 바쁨", START_TEXT, "연결", "놓친", "버린"];
    for s in [NetState::Connected, NetState::NoCollector, NetState::VerifyFailed, NetState::VersionMismatch, NetState::StartFailed, NetState::Busy] {
        Sink::state(&l, s);
        let t = l.status();
        assert!(t.len() <= 256, "길이 {}", t.len());
        assert!(t.starts_with(s.text()), "{t}");
        // 긍정 전제: 숫자가 정확한 글자로 들어감
        assert!(t.contains("18446744073709551615"), "놓친·버린 수 글자: {t}");
        assert!(!t.contains("12345"), "unowned 수는 내보내지 않음: {t}");
        let mut rest = t.clone();
        for f in fixed {
            rest = rest.replace(f, "");
        }
        assert!(rest.chars().all(|c| c.is_ascii_digit() || c == ' ' || c == '·'), "고정 글자·숫자 밖: {rest:?}");
    }
}

#[test]
fn b20_lost_uses_last_value_per_connection_and_never_shrinks() {
    let (l, _) = link();
    Sink::state(&l, NetState::Connected);
    Sink::status(&l, 5, 0);
    Sink::status(&l, 7, 0);
    assert_eq!(l.lost(), 7, "누적값 — 더하지 않음");
    Sink::state(&l, NetState::NoCollector);
    assert_eq!(l.lost(), 7);
    Sink::state(&l, NetState::Connected);
    Sink::status(&l, 2, 0);
    assert_eq!(l.lost(), 9, "다시 붙으면 앞 연결 값에 이어 더함");
    Sink::status(&l, 4, 0);
    assert_eq!(l.lost(), 11);
    assert!(l.status().contains("놓친 11"), "{}", l.status());
    Sink::dropped(&l, 1);
    Sink::dropped(&l, 2);
    assert_eq!(l.dropped(), 2, "버린 수는 누적값 그대로");
    Sink::status(&l, u64::MAX, 0);
    assert_eq!(l.lost(), u64::MAX, "넘침은 포화");
}

#[test]
fn b21_b22_pause_stops_new_rows_but_keeps_names_and_state() {
    let (l, paused) = link();
    Sink::event(&l, start(6000, r"\Device\HarddiskVolume3\Windows\System32\curl.exe"));
    Sink::event(&l, conn(6000, 1));
    assert_eq!(l.conn_count(), 1, "긍정 전제: 멈추지 않으면 줄이 생김");
    paused.store(true, Ordering::SeqCst);
    Sink::event(&l, conn(6000, 2));
    Sink::event(&l, start(7000, r"\Device\HarddiskVolume3\Tools\wget.exe"));
    Sink::event(&l, conn(7000, 3));
    assert_eq!(l.conn_count(), 1, "멈춘 동안 새 연결 줄 0");
    Sink::state(&l, NetState::VerifyFailed);
    assert!(l.status().starts_with("수집기 확인 실패"), "멈춤 중에도 상태 갱신: {}", l.status());
    paused.store(false, Ordering::SeqCst);
    assert_eq!(l.conn_count(), 1, "멈춘 동안 들어온 줄은 재개 뒤에도 0");
    Sink::event(&l, conn(7000, 4));
    assert_eq!(l.conn_count(), 2);
    let rows = l.conns();
    assert_eq!(rows.last().map(|r| r.prog.as_str()), Some("wget.exe"), "멈춘 동안 본 프로그램 이름을 기억");
}

#[test]
fn b18_long_image_path_is_capped_and_keeps_program_name() {
    let (l, _) = link();
    let long = format!(r"\Device\HarddiskVolume3\{}\long.exe", "가".repeat(5000));
    Sink::event(&l, start(8000, &long));
    Sink::event(&l, conn(8000, 1));
    let short = r"\Device\HarddiskVolume3\a\short.exe";
    Sink::event(&l, start(8001, short));
    Sink::event(&l, conn(8001, 2));
    let rows = l.conns();
    assert_eq!(rows.len(), 2, "긍정 전제: 두 줄 보관");
    let r = &rows[0];
    assert!(r.path.chars().count() <= MAX_PATH_CHARS, "경로 글자 수 {}", r.path.chars().count());
    assert!(r.path.starts_with('…') && r.path.ends_with(r"\long.exe"), "앞을 자르고 표시: {}", &r.path[..20.min(r.path.len())]);
    assert_eq!(r.prog, "long.exe");
    assert_eq!(rows[1].path, short, "짧은 경로는 그대로");
}

#[test]
fn b12_table_len_counts_rows_without_cloning() {
    let mut t = Table::new(Limits::default());
    t.push(&start(9000, r"\Device\HarddiskVolume3\a\x.exe"));
    for i in 1..=3 {
        t.push(&conn(9000, i));
    }
    assert_eq!(t.conns().len(), 3, "긍정 전제");
    assert_eq!(t.len(), 3);
    let (l, _) = link();
    for i in 1..=3 {
        Sink::event(&l, conn(9000, i));
    }
    assert_eq!(l.conn_count(), 3);
    assert!(l.status().contains("연결 3"), "{}", l.status());
}

// ---- 클라이언트 바뀐 동작(D-B6·D-B7) ----

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
fn test_pipe(tag: &str) -> String {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    format!(r"\\.\pipe\sumun-net4bt-{}-{}-{tag}", std::process::id(), nanos % 1_000_000_000)
}
struct H(usize);
impl H {
    fn h(&self) -> HANDLE {
        self.0 as HANDLE
    }
}
impl Drop for H {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.h()) };
    }
}
fn instance(name: &str) -> H {
    let w = wide(name);
    let h = unsafe {
        CreateNamedPipeW(w.as_ptr(), PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT, PIPE_UNLIMITED_INSTANCES, 65536, 65536, 0, std::ptr::null())
    };
    assert_ne!(h, INVALID_HANDLE_VALUE, "시험 파이프 만들기");
    H(h as usize)
}
fn accept(h: &H) -> bool {
    unsafe { ConnectNamedPipe(h.h(), std::ptr::null_mut()) != 0 || GetLastError() == 535 }
}
fn put(h: &H, b: &[u8]) -> bool {
    let mut n = 0u32;
    unsafe { WriteFile(h.h(), b.as_ptr(), b.len() as u32, &mut n, std::ptr::null_mut()) != 0 }
}
// 연결마다 script(연결 번호). 시험 파이프 준비 뒤 돌려줌
fn serve(name: &str, stop: Arc<AtomicBool>, script: impl Fn(&H, usize) + Send + 'static) -> thread::JoinHandle<()> {
    let name = name.to_string();
    let first = instance(&name);
    thread::spawn(move || {
        let mut n = 0;
        let mut next = Some(first);
        while !stop.load(Ordering::SeqCst) {
            let s = next.take().unwrap_or_else(|| instance(&name));
            if !accept(&s) || stop.load(Ordering::SeqCst) {
                continue;
            }
            n += 1;
            script(&s, n);
            unsafe { DisconnectNamedPipe(s.h()) };
        }
    })
}
fn wake(name: &str) {
    let _ = sumun::core::net_client_win::open_pipe(name);
}
fn wait_until(ms: u64, f: impl Fn() -> bool) -> bool {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        if f() {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    f()
}

// 디버그 판정만 받는 가짜 OS 사실
struct Accept;
impl Os for Accept {
    fn service(&mut self) -> Service {
        Service::NotInstalled
    }
    fn facts(&mut self, pipe: &PipeHandle, _e: &Path) -> Facts {
        let pid = server_pid(pipe).unwrap_or(0);
        Facts { service: Service::NotInstalled, server_pid: Ok(pid.max(100)), owner: Ok("S-1-5-21-1-2-3-1001".into()), same_file: Ok(true) }
    }
}

#[derive(Clone, Default)]
struct Rec {
    states: Arc<Mutex<Vec<NetState>>>,
    events: Arc<AtomicUsize>,
    panic_first: bool,
}
impl Sink for Rec {
    fn state(&self, s: NetState) {
        self.states.lock().unwrap_or_else(|e| e.into_inner()).push(s);
    }
    fn event(&self, _e: RawEvent) {
        let n = self.events.fetch_add(1, Ordering::SeqCst);
        if self.panic_first && n == 0 {
            panic!("시험 주입 패닉");
        }
    }
    fn status(&self, _l: u64, _u: u64) {}
    fn dropped(&self, _n: u64) {}
}
impl Rec {
    fn states(&self) -> Vec<NetState> {
        self.states.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

#[test]
fn b24_d_b6_close_before_hello_after_judge_is_busy() {
    let name = test_pipe("busy");
    let stop = Arc::new(AtomicBool::new(false));
    // 받자마자 판 줄 없이 끊음(자리 없음)
    let srv = serve(&name, stop.clone(), |_, _| thread::sleep(Duration::from_millis(100)));
    let rec = Rec::default();
    let c = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(Accept), Box::new(rec.clone()));
    assert!(wait_until(5000, || rec.states().contains(&NetState::Busy)), "판 줄 전 닫힘 → 바쁨: {:?}", rec.states());
    assert!(!rec.states().contains(&NetState::NoCollector), "수집기 없음이 아님: {:?}", rec.states());
    c.stop();
    stop.store(true, Ordering::SeqCst);
    wake(&name);
    srv.join().unwrap();
    // 긍정 전제: 판 줄 뒤에 닫히면 수집기 없음(구별이 실제로 됨)
    let name2 = test_pipe("after");
    let stop2 = Arc::new(AtomicBool::new(false));
    let srv2 = serve(&name2, stop2.clone(), |s, _| {
        put(s, format!("{HELLO}\n").as_bytes());
        thread::sleep(Duration::from_millis(300));
    });
    let rec2 = Rec::default();
    let c2 = spawn(Target::Debug(name2.clone()), PathBuf::from("x"), Box::new(Accept), Box::new(rec2.clone()));
    assert!(wait_until(5000, || rec2.states().windows(2).any(|w| w == [NetState::Connected, NetState::NoCollector])), "판 줄 뒤 닫힘: {:?}", rec2.states());
    c2.stop();
    stop2.store(true, Ordering::SeqCst);
    wake(&name2);
    srv2.join().unwrap();
}

#[test]
fn b16_d_b7_sink_panic_is_isolated_and_reconnects() {
    let name = test_pipe("panic");
    let stop = Arc::new(AtomicBool::new(false));
    let ev_line = raw_event_line(&start(5000, "MARK-B16")).unwrap();
    let srv = serve(&name, stop.clone(), move |s, _| {
        put(s, format!("{HELLO}\n{ev_line}\n").as_bytes());
        thread::sleep(Duration::from_millis(1500));
    });
    let rec = Rec { panic_first: true, ..Rec::default() };
    let c = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(Accept), Box::new(rec.clone()));
    assert!(
        wait_until(8000, || {
            let s = rec.states();
            let i = s.iter().position(|x| *x == NetState::VerifyFailed);
            i.is_some_and(|i| s[i + 1..].contains(&NetState::Connected))
        }),
        "패닉 → 확인 실패 → 다시 연결됨: {:?}",
        rec.states()
    );
    assert!(rec.events.load(Ordering::SeqCst) >= 2, "다시 붙은 뒤 이벤트를 계속 받음");
    let s = rec.states();
    let i = s.iter().position(|x| *x == NetState::VerifyFailed).unwrap();
    assert!(s[..i].contains(&NetState::Connected), "긍정 전제: 패닉 전에 연결됨");
    c.stop();
    stop.store(true, Ordering::SeqCst);
    wake(&name);
    srv.join().unwrap();
}
