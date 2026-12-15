// [NET-9b] 회귀 — 신원 모름 연결 폭주 중 앱의 실제 열기·다시 붙기(docs/ai/net9-cases.md AF16)와 연결마다 원천 시작·멈춤(AF15).
// 이 노드는 제품 코드를 바꾸지 않는다: 지금 동작(NET-9 뒤)이 지켜야 할 것을 고정한다(O9 — red 대상 밖).
// 앱 쪽은 실제 `net_client_win::spawn`(열기 open_pipe: SQOS 식별·231이면 300ms × 3번, 끊기면 1초 뒤 다시) + 가짜 OS 사실(같은 파일 참 — 디버그 판정).
// 폭주는 이 프로세스(같은 사용자)의 SQOS 없음·익명 연결 = 신원 모름. "없다" 단언 앞에 긍정 전제(O30).

use std::path::{Path, PathBuf};
use std::os::windows::fs::OpenOptionsExt;
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use sumun::core::collector::{Hub, HubLimits, Publisher, Source, HELLO};
use sumun::core::net_client::{Facts, NetState, Service, Target};
use sumun::core::net_client_win::{server_pid, spawn, Os, PipeHandle, Sink};
use sumun::core::netconn::RawEvent;
use sumun::core::pipe_server::{serve, Server};

const SQOS_PRESENT: u32 = 0x0010_0000;
const ANON: u32 = 0;

static SEQ: AtomicU32 = AtomicU32::new(0);
fn pipe_name(tag: &str) -> String {
    format!(r"\\.\pipe\sumun-net9b-test-{}-{}-{tag}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst))
}

// 세기 원천: 시작마다 `delay` 잠듦(실제 ETW 세션 시작을 흉내 — 받아들이기를 얼마나 막는지 보려고). 켜진 채 다시 시작하면 겹침으로 셈
#[derive(Default)]
struct Count {
    starts: AtomicU64,
    stops: AtomicU64,
    overlap: AtomicU64,
    on: AtomicBool,
}
struct SlowSource {
    c: Arc<Count>,
    delay: Duration,
}
impl Source for SlowSource {
    fn start(&mut self, _out: Publisher) {
        if self.c.on.swap(true, Ordering::SeqCst) {
            self.c.overlap.fetch_add(1, Ordering::SeqCst);
        }
        self.c.starts.fetch_add(1, Ordering::SeqCst);
        thread::sleep(self.delay);
    }
    fn stop(&mut self) {
        self.c.on.store(false, Ordering::SeqCst);
        self.c.stops.fetch_add(1, Ordering::SeqCst);
    }
}
fn rig(name: &str, delay: Duration) -> (Server, Hub, Arc<Count>) {
    let c = Arc::new(Count::default());
    let hub = Hub::new(Box::new(SlowSource { c: c.clone(), delay }), HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() });
    let s = serve(name, hub.clone(), Duration::from_millis(200));
    assert!(s.is_ok(), "서버 시작: {:?}", s.as_ref().err());
    (s.unwrap(), hub, c)
}

fn try_open(name: &str, sqos: Option<u32>) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    if let Some(q) = sqos {
        o.security_qos_flags(SQOS_PRESENT | q);
    }
    o.open(name)
}
// 신원 모름 자리 하나(판 줄을 읽고 쥠)
fn hold(name: &str) -> std::fs::File {
    let t = Instant::now();
    loop {
        if let Ok(mut f) = try_open(name, None) {
            let mut b = [0u8; 256];
            let n = f.read(&mut b).unwrap_or(0);
            assert!(String::from_utf8_lossy(&b[..n]).starts_with(HELLO), "assertion failed: 신원 모름 자리 판 줄");
            return f;
        }
        assert!(t.elapsed() < Duration::from_secs(30), "assertion failed: 신원 모름 자리 열기");
        thread::sleep(Duration::from_millis(10));
    }
}

// 폭주: 스레드마다 SQOS 없음·익명 번갈아 열자마자 닫기. 열기 성공 수를 셈
struct Flood {
    stop: Arc<AtomicBool>,
    opened: Arc<AtomicU64>,
    ts: Vec<thread::JoinHandle<()>>,
}
fn flood(name: &str, workers: usize) -> Flood {
    let stop = Arc::new(AtomicBool::new(false));
    let opened = Arc::new(AtomicU64::new(0));
    let ts = (0..workers)
        .map(|w| {
            let (name, stop, opened) = (name.to_string(), stop.clone(), opened.clone());
            thread::spawn(move || {
                let mut k = w;
                while !stop.load(Ordering::SeqCst) {
                    k += 1;
                    match try_open(&name, if k % 2 == 0 { None } else { Some(ANON) }) {
                        Ok(f) => {
                            drop(f);
                            opened.fetch_add(1, Ordering::SeqCst);
                        }
                        Err(_) => thread::sleep(Duration::from_millis(1)),
                    }
                }
            })
        })
        .collect();
    Flood { stop, opened, ts }
}
impl Flood {
    fn end(self) -> u64 {
        self.stop.store(true, Ordering::SeqCst);
        for t in self.ts {
            t.join().unwrap();
        }
        self.opened.load(Ordering::SeqCst)
    }
}

// 가짜 OS 사실: 디버그 판정(같은 파일)만 참
struct FakeOs;
impl Os for FakeOs {
    fn service(&mut self) -> Service {
        Service::NotInstalled
    }
    fn facts(&mut self, pipe: &PipeHandle, _expected: &Path) -> Facts {
        let pid = server_pid(pipe).unwrap_or(0);
        Facts { service: Service::NotInstalled, server_pid: Ok(pid.max(100)), owner: Ok(String::new()), same_file: Ok(true) }
    }
}
#[derive(Clone, Default)]
struct Rec(Arc<Mutex<Vec<NetState>>>);
impl Sink for Rec {
    fn state(&self, s: NetState) {
        self.0.lock().unwrap().push(s);
    }
    fn event(&self, _e: RawEvent) {}
    fn status(&self, _lost: u64, _unowned: u64) {}
    fn dropped(&self, _n: u64) {}
}
impl Rec {
    fn connected(&self) -> bool {
        self.0.lock().unwrap().contains(&NetState::Connected)
    }
    fn busy(&self) -> usize {
        self.0.lock().unwrap().iter().filter(|s| **s == NetState::Busy).count()
    }
}
// 앱이 붙을 때까지(마감 ms). 붙은 시각(ms) 또는 None
fn app_until_connected(rec: &Rec, ms: u64) -> Option<u128> {
    let t = Instant::now();
    while t.elapsed() < Duration::from_millis(ms) {
        if rec.connected() {
            return Some(t.elapsed().as_millis());
        }
        thread::sleep(Duration::from_millis(20));
    }
    None
}
fn wait_for(what: &str, ms: u64, f: impl Fn() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_millis(ms), "assertion failed: {what}");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn r1_af16_app_reconnects_during_flood_at_unknown_cap() {
    let name = pipe_name("r1");
    let (srv, _hub, _c) = rig(&name, Duration::ZERO);
    let held: Vec<_> = (0..8).map(|_| hold(&name)).collect();
    let fl = flood(&name, 12);
    thread::sleep(Duration::from_millis(1000));
    let rec = Rec::default();
    let app = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(FakeOs), Box::new(rec.clone()));
    let at = app_until_connected(&rec, 10_000);
    let busy = rec.busy();
    app.stop();
    let opened = fl.end();
    let st = srv.stats();
    println!("[NET-9b r1] 앱 붙음 {at:?}ms, 앱 바쁨 상태 {busy}번, 폭주 열기 {opened}, 판 줄 없이 끊음 {}", st.closed_full);
    assert!(opened >= 100, "assertion failed: 긍정 전제 — 폭주 열기 성공 {opened} ≥ 100");
    assert!(st.closed_full >= 50, "assertion failed: 긍정 전제 — 폭주가 상한에서 끊김 {} ≥ 50", st.closed_full);
    assert!(at.is_some(), "assertion failed: 폭주 중 앱이 10초 안에 연결됨(바쁨 상태 {busy}번)");
    drop(held);
    srv.stop();
}

#[test]
fn r2_af15_af16_unknown_churn_starts_source_without_overlap_and_app_connects() {
    let name = pipe_name("r2");
    let (srv, hub, c) = rig(&name, Duration::from_millis(30));
    let fl = flood(&name, 12);
    thread::sleep(Duration::from_millis(1000));
    let before_app = c.starts.load(Ordering::SeqCst);
    let rec = Rec::default();
    let app = spawn(Target::Debug(name.clone()), PathBuf::from("x"), Box::new(FakeOs), Box::new(rec.clone()));
    let at = app_until_connected(&rec, 10_000);
    let busy = rec.busy();
    let opened = fl.end();
    let all = c.starts.load(Ordering::SeqCst);
    println!("[NET-9b r2] 앱 전 1초 원천 시작 {before_app}, 전체 시작 {all}, 앱 붙음 {at:?}ms, 앱 바쁨 상태 {busy}번, 폭주 열기 {opened}");
    assert!(before_app >= 3, "assertion failed: 긍정 전제 — 앱 전 1초 동안 신원 모름 연결이 원천을 켜고 끔 {before_app} ≥ 3");
    assert!(at.is_some(), "assertion failed: 폭주 중 앱이 10초 안에 연결됨(바쁨 상태 {busy}번)");
    assert_eq!(c.overlap.load(Ordering::SeqCst), 0, "원천이 켜진 채 다시 시작한 횟수");
    // 폭주가 끝나도 앱이 붙어 있으면 원천은 켜짐, 앱이 떠나면 2초 안에 꺼짐(net3 M11·net3b B18 회귀)
    thread::sleep(Duration::from_millis(500));
    assert!(hub.running() && c.on.load(Ordering::SeqCst), "assertion failed: 앱이 붙은 동안 원천 켜짐");
    app.stop();
    wait_for("앱이 떠난 뒤 2초 안에 원천 꺼짐", 2000, || !hub.running() && !c.on.load(Ordering::SeqCst));
    assert_eq!(c.starts.load(Ordering::SeqCst), c.stops.load(Ordering::SeqCst), "시작 수 = 멈춤 수");
    assert_eq!(c.overlap.load(Ordering::SeqCst), 0, "끝까지 겹쳐 시작 0");
    srv.stop();
}
