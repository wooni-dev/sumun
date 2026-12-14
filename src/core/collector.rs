//! [NET-3] 수집기(sumun-collector)의 OS를 부르지 않는 부분(docs/ai/net3-cases.md, 결정 D5·D8·D-M1·D-M2).
//! - 인자: 릴리스는 인자 0개만(고정 이름). `--pipe`·`--replay`는 디버그 빌드에만 컴파일된다(M16 — 릴리스 실행 파일에 그 글자 없음).
//! - 재생 줄: `\n`으로 나누고(끝 `\r`·처음 BOM 뺌), 상한을 넘는 줄·UTF-8 아닌 줄은 버리고 센다(M17). 이벤트로 엄격히 읽은 뒤
//!   보이는 ASCII 한 줄로 다시 써서 내보낸다(M10 — 줄 구분 주입 0).
//! - 허브: 클라이언트가 0→1일 때 원천 시작, 1→0일 때 멈춤(D5·N39). 세대 번호로 멈춘 원천의 줄을 버린다(M11).
//!   클라이언트마다 밀린 몫 상한을 넘으면 그 클라이언트만 닫는다(M8·M9 — 닫힌 뒤 데이터 0). 첫 줄은 판 줄, 조용하면 심장 박동(M12).
//! - [NET-3b] 클라이언트 종류(docs/ai/net3b-cases.md B1·B10·B23): 계정(파이프 서버가 연결 토큰으로 확인 — 그 계정 줄·시스템 줄·계정 없는 줄),
//!   신원 모름(계정 없는 줄만 — 판 줄·재생·상태), 시험(`attach()` — 모두). 거르기는 큐에 넣을 때 한다(남의 줄이 파이프 바이트에 0).
//!   신원 모르는 연결과 신원 있는 연결은 상한을 따로 센다(B23 ⓒ), 신원 있는 연결은 계정마다 상한(D-M5 (나)).
use crate::core::netconn::RawEvent;
use crate::core::route::Owner;
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};

/// 릴리스(서비스) 파이프 이름
pub const RELEASE_PIPE: &str = r"\\.\pipe\sumun-collector";
/// 모든 클라이언트가 처음 받는 줄(판 — N12는 NET-4에서 앱이 본다)
pub const HELLO: &str = r#"{"sumun_collector":1}"#;
/// 보낼 줄이 없을 때 보내는 줄 — 떠난 클라이언트를 쓰기 오류로 알아챈다(M12)
pub const HEARTBEAT: &str = r#"{"hb":1}"#;
/// 재생 줄 한 줄의 상한(바이트, 줄바꿈 빼고)
pub const MAX_LINE: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Args {
    pub pipe: String,
    pub replay: Option<PathBuf>,
    /// 실제 ETW 원천 — 릴리스는 늘(서비스로만 — NET-3c), 디버그는 `--etw`(NET-3b, 관리자 실측용)
    pub etw: bool,
    /// [NET-3c] 디버그 시험 원천: 시작하면 패닉 — 패닉이면 프로세스가 끝나는지 본다(C21·D-C8). 릴리스에는 없음(C20)
    pub panic_test: bool,
}

/// 인자 읽기. `debug`는 부르는 쪽이 `cfg!(debug_assertions)`를 넘긴다
pub fn parse_args(args: &[String], debug: bool) -> Result<Args, String> {
    if !debug {
        if !args.is_empty() {
            return Err("릴리스 수집기는 인자를 받지 않습니다".to_string());
        }
        return Ok(Args { pipe: RELEASE_PIPE.to_string(), replay: None, etw: true, panic_test: false });
    }
    debug_args(args)
}

#[cfg(not(debug_assertions))]
fn debug_args(_args: &[String]) -> Result<Args, String> {
    Err("디버그 빌드가 아닙니다".to_string())
}

#[cfg(debug_assertions)]
fn debug_args(args: &[String]) -> Result<Args, String> {
    let mut pipe = None;
    let mut replay = None;
    let mut etw = false;
    let mut panic_test = false;
    for a in args {
        if let Some(v) = a.strip_prefix("--pipe=") {
            if pipe.replace(v.to_string()).is_some() {
                return Err("--pipe가 두 번".to_string());
            }
        } else if let Some(v) = a.strip_prefix("--replay=") {
            if replay.replace(v.to_string()).is_some() {
                return Err("--replay가 두 번".to_string());
            }
        } else if a == "--etw" {
            if std::mem::replace(&mut etw, true) {
                return Err("--etw가 두 번".to_string());
            }
        } else if a == "--panic-test" {
            if std::mem::replace(&mut panic_test, true) {
                return Err("--panic-test가 두 번".to_string());
            }
        } else {
            return Err("모르는 인자".to_string());
        }
    }
    if etw && replay.is_some() {
        return Err("--etw와 --replay는 함께 쓰지 않습니다".to_string());
    }
    if panic_test && (etw || replay.is_some()) {
        return Err("--panic-test는 원천 인자와 함께 쓰지 않습니다".to_string());
    }
    let pipe = pipe.ok_or("디버그 수집기는 --pipe가 필요합니다")?;
    if !test_pipe_name(&pipe) {
        return Err(r"--pipe는 \\.\pipe\sumun-<글자·숫자·->만(릴리스 이름 제외)".to_string());
    }
    let replay = match replay {
        None => None,
        Some(p) => Some(replay_file(&p)?),
    };
    Ok(Args { pipe, replay, etw, panic_test })
}

#[cfg(debug_assertions)]
fn test_pipe_name(p: &str) -> bool {
    let Some(rest) = p.strip_prefix(r"\\.\pipe\sumun-") else { return false };
    !rest.is_empty()
        && rest.len() <= 64
        && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !p.eq_ignore_ascii_case(RELEASE_PIPE)
}

// X:\ 로 시작하는 로컬 경로의 보통 파일만(UNC·장치·\\?\·상대·예약 이름·폴더·링크 거부 — M18). 파일 시스템은 접두사 검사 뒤에만 본다
#[cfg(debug_assertions)]
fn replay_file(p: &str) -> Result<PathBuf, String> {
    let b = p.as_bytes();
    let local = b.len() > 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\' && !p.chars().any(|c| c.is_control());
    if !local {
        return Err("--replay는 X:\\로 시작하는 로컬 파일 경로만".to_string());
    }
    match std::fs::symlink_metadata(p) {
        Ok(m) if m.file_type().is_file() => Ok(PathBuf::from(p)),
        _ => Err("--replay 파일이 없거나 보통 파일이 아닙니다".to_string()),
    }
}

/// 바이트 흐름 → 줄. 끝나지 않은 줄은 다음 push까지 기다린다
pub struct LineSplitter {
    max: usize,
    buf: Vec<u8>,
    skipping: bool,
    first_line: bool,
    dropped: u64,
}

impl LineSplitter {
    pub fn new(max: usize) -> LineSplitter {
        LineSplitter { max, buf: Vec::new(), skipping: false, first_line: true, dropped: 0 }
    }

    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        let mut rest = bytes;
        loop {
            match rest.iter().position(|&c| c == b'\n') {
                Some(i) => {
                    let part = &rest[..i];
                    rest = &rest[i + 1..];
                    if self.skipping {
                        self.skipping = false;
                        self.first_line = false;
                    } else if self.buf.len() + part.len() > self.max {
                        self.dropped += 1;
                        self.buf.clear();
                        self.first_line = false;
                    } else {
                        self.buf.extend_from_slice(part);
                        let line = std::mem::take(&mut self.buf);
                        if let Some(s) = self.finish(line) {
                            out.push(s);
                        }
                    }
                }
                None => {
                    if !self.skipping {
                        if self.buf.len() + rest.len() > self.max {
                            self.skipping = true;
                            self.dropped += 1;
                            self.buf = Vec::new();
                        } else {
                            self.buf.extend_from_slice(rest);
                        }
                    }
                    return out;
                }
            }
        }
    }

    fn finish(&mut self, mut line: Vec<u8>) -> Option<String> {
        if line.last() == Some(&b'\r') {
            line.pop();
        }
        if std::mem::replace(&mut self.first_line, false) && line.starts_with(&[0xef, 0xbb, 0xbf]) {
            line.drain(..3);
        }
        if line.is_empty() {
            return None;
        }
        match String::from_utf8(line) {
            Ok(s) => Some(s),
            Err(_) => {
                self.dropped += 1;
                None
            }
        }
    }

    /// 버린 줄 수(상한 넘음·UTF-8 아님)
    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    /// 아직 끝나지 않은 줄로 담아 둔 바이트
    pub fn buffered(&self) -> usize {
        self.buf.len()
    }
}

/// 재생 줄 하나 → 내보낼 줄(이벤트가 아니면 None). 출력은 0x20~0x7E만(ASCII 밖은 \uXXXX)
pub fn event_line(line: &str) -> Option<String> {
    raw_event_line(&RawEvent::from_json_line(line)?)
}

/// 이벤트 → 내보낼 줄(0x20~0x7E만 — 줄 구분 주입 0). 실제 ETW 원천도 이것으로 쓴다
pub fn raw_event_line(e: &RawEvent) -> Option<String> {
    let v = serde_json::json!({ "provider": e.provider, "id": e.id, "header_pid": e.header_pid, "data": e.data });
    let s = serde_json::to_string(&v).ok()?;
    Some(ascii_only(&s))
}

/// [NET-8] 목록 이름 줄 `{"proc_name":{"pid":N,"name":"…"}}`(D-P1 (가) — 이벤트 줄과 다른 꼴, 앱이 따로 엄격 분류).
/// 0x20~0x7E만(raw_event_line과 같은 바꿈 — 줄 구분 주입 0). PID 0·4(커널 — 고정 "System")·빈 이름은 None
pub fn proc_name_line(pid: u32, name: &str) -> Option<String> {
    if pid == 0 || pid == 4 || name.is_empty() {
        return None;
    }
    let s = serde_json::to_string(&serde_json::json!({ "proc_name": { "pid": pid, "name": name } })).ok()?;
    Some(ascii_only(&s))
}

// ASCII 밖 글자는 \uXXXX(JSON 글자 안에서만 쓰임 — serde가 이미 따옴표·제어 문자를 바꿈)
fn ascii_only(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if (c as u32) < 0x7f {
            out.push(c);
        } else {
            let mut u = [0u16; 2];
            for w in c.encode_utf16(&mut u) {
                out.push_str(&format!("\\u{:04x}", w));
            }
        }
    }
    out
}

/// 이벤트 원천(실제 ETW는 NET-3b, 재생은 ReplaySource). start·stop은 허브가 차례로 부른다.
/// start 안에서 바로 publish해도 된다. stop은 기다리지 말고 멈추라고만 알린다(멈춘 뒤의 줄은 허브가 버린다)
pub trait Source: Send + 'static {
    fn start(&mut self, out: Publisher);
    fn stop(&mut self);
}

/// 원천이 줄을 넣는 손잡이. 그 원천이 멈춘 뒤에는 false
#[derive(Clone)]
pub struct Publisher {
    hub: Weak<Inner>,
    gen: u64,
}

impl Publisher {
    /// 계정 없는 줄(판·재생·상태) — 모든 클라이언트에
    pub fn publish(&self, line: &str) -> bool {
        self.deliver(line, None)
    }

    /// 계정 줄: 시스템이면 신원 있는 모든 앱에, 계정이면 그 계정 앱에만. 신원 모르는 연결에는 0(B1)
    pub fn publish_to(&self, line: &str, owner: &Owner) -> bool {
        self.deliver(line, Some(owner))
    }

    fn deliver(&self, line: &str, owner: Option<&Owner>) -> bool {
        let Some(inner) = self.hub.upgrade() else { return false };
        let mut st = inner.st.lock().unwrap();
        if st.gen != self.gen || !st.running {
            return false;
        }
        let cap = inner.limits.max_queue;
        for q in st.clients.values_mut() {
            if q.closed || !q.kind.wants(owner) {
                continue;
            }
            if q.buf.len() + line.len() + 1 > cap {
                q.closed = true;
                q.buf = Vec::new();
            } else {
                q.buf.extend_from_slice(line.as_bytes());
                q.buf.push(b'\n');
            }
        }
        drop(st);
        inner.cv.notify_all();
        true
    }
}

#[derive(Debug, Clone, Copy)]
pub struct HubLimits {
    /// 연결 상한 — 신원 모르는(시험 포함) 연결과 신원 있는 연결을 따로 센다
    pub max_clients: usize,
    /// 신원 있는 연결의 계정마다 상한(D-M5 (나))
    pub max_per_account: usize,
    pub max_queue: usize,
    pub heartbeat: Duration,
}

impl Default for HubLimits {
    fn default() -> HubLimits {
        HubLimits { max_clients: 8, max_per_account: 4, max_queue: 4 * 1024 * 1024, heartbeat: Duration::from_secs(1) }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Kind {
    /// 시험(`attach()`): 모든 줄
    Any,
    /// 신원 모름: 계정 없는 줄만
    Unknown,
    /// 그 계정(SID): 그 계정 줄·시스템 줄·계정 없는 줄
    Account(String),
}

impl Kind {
    fn wants(&self, owner: Option<&Owner>) -> bool {
        match (self, owner) {
            (_, None) | (Kind::Any, _) => true,
            (Kind::Unknown, Some(_)) => false,
            (Kind::Account(_), Some(Owner::System)) => true,
            (Kind::Account(me), Some(Owner::Account(o))) => me == o,
        }
    }
    fn identified(&self) -> bool {
        matches!(self, Kind::Account(_))
    }
}

struct Queue {
    kind: Kind,
    buf: Vec<u8>,
    closed: bool,
    // 다음 next()가 기다리지 않고 심장 박동을 돌려줌(nudge)
    beat: bool,
}

struct State {
    clients: HashMap<u64, Queue>,
    next_id: u64,
    gen: u64,
    running: bool,
    shut: bool,
}

struct Inner {
    // 잠금 순서: life → st
    life: Mutex<Box<dyn Source>>,
    st: Mutex<State>,
    cv: Condvar,
    limits: HubLimits,
}

#[derive(Clone)]
pub struct Hub(Arc<Inner>);

impl Hub {
    pub fn new(source: Box<dyn Source>, limits: HubLimits) -> Hub {
        Hub(Arc::new(Inner {
            life: Mutex::new(source),
            st: Mutex::new(State { clients: HashMap::new(), next_id: 0, gen: 0, running: false, shut: false }),
            cv: Condvar::new(),
            limits,
        }))
    }

    /// 새 시험 클라이언트 — 모든 줄을 받는다(상한이거나 닫혔으면 None). 첫 데이터는 판 줄
    pub fn attach(&self) -> Option<Client> {
        self.attach_as(Kind::Any)
    }

    /// 신원을 모르는 연결(SQOS 없음·익명) — 계정 없는 줄만
    pub fn attach_unknown(&self) -> Option<Client> {
        self.attach_as(Kind::Unknown)
    }

    /// 계정 `sid`로 확인된 연결 — 그 계정 줄·시스템 줄·계정 없는 줄
    pub fn attach_account(&self, sid: &str) -> Option<Client> {
        self.attach_as(Kind::Account(sid.to_string()))
    }

    fn attach_as(&self, kind: Kind) -> Option<Client> {
        let mut src = self.0.life.lock().unwrap();
        let (id, start) = {
            let mut st = self.0.st.lock().unwrap();
            if st.shut {
                return None;
            }
            let pool = st.clients.values().filter(|q| q.kind.identified() == kind.identified()).count();
            if pool >= self.0.limits.max_clients {
                return None;
            }
            if kind.identified() && st.clients.values().filter(|q| q.kind == kind).count() >= self.0.limits.max_per_account {
                return None;
            }
            st.next_id += 1;
            let id = st.next_id;
            let mut buf = HELLO.as_bytes().to_vec();
            buf.push(b'\n');
            st.clients.insert(id, Queue { kind, buf, closed: false, beat: false });
            let start = !st.running;
            if start {
                st.gen += 1;
                st.running = true;
            }
            (id, start.then_some(st.gen))
        };
        if let Some(gen) = start {
            src.start(Publisher { hub: Arc::downgrade(&self.0), gen });
        }
        Some(Client { hub: self.0.clone(), id })
    }

    pub fn clients(&self) -> usize {
        self.0.st.lock().unwrap().clients.len()
    }

    /// 원천이 도는 중인가
    pub fn running(&self) -> bool {
        self.0.st.lock().unwrap().running
    }

    /// 붙은 클라이언트 모두에 지금 심장 박동을 보내게 한다 — 떠난 클라이언트를 쓰기 오류로 바로 알아채 자리를 비운다(상한에 닿았을 때)
    pub fn nudge(&self) {
        for q in self.0.st.lock().unwrap().clients.values_mut() {
            q.beat = true;
        }
        self.0.cv.notify_all();
    }

    /// [NET-9] 계정 `sid`로 붙은 클라이언트에만 심장 박동을 보내게 한다(D-AF4 (나))
    pub fn nudge_account(&self, sid: &str) {
        let mut st = self.0.st.lock().unwrap();
        for q in st.clients.values_mut() {
            if matches!(&q.kind, Kind::Account(s) if s == sid) {
                q.beat = true;
            }
        }
        drop(st);
        self.0.cv.notify_all();
    }

    /// [NET-9] 신원 모름으로 붙은 클라이언트에만 심장 박동을 보내게 한다(신원 모름 상한 — 신원 있는 클라이언트는 깨우지 않음)
    pub fn nudge_unknown(&self) {
        let mut st = self.0.st.lock().unwrap();
        for q in st.clients.values_mut() {
            if q.kind == Kind::Unknown {
                q.beat = true;
            }
        }
        drop(st);
        self.0.cv.notify_all();
    }

    /// 닫혔는가(close_all 뒤)
    pub fn is_shut(&self) -> bool {
        self.0.st.lock().unwrap().shut
    }

    /// 모든 클라이언트를 닫고 새 클라이언트를 받지 않는다(수집기 끝)
    pub fn close_all(&self) {
        let mut src = self.0.life.lock().unwrap();
        let stop = {
            let mut st = self.0.st.lock().unwrap();
            st.shut = true;
            for q in st.clients.values_mut() {
                q.closed = true;
                q.buf = Vec::new();
            }
            let was = st.running;
            if was {
                st.running = false;
                st.gen += 1;
            }
            was
        };
        if stop {
            src.stop();
        }
        self.0.cv.notify_all();
    }
}

/// 붙은 클라이언트 하나의 몫. 버리면(drop) 떠난 것으로 센다
pub struct Client {
    hub: Arc<Inner>,
    id: u64,
}

impl Client {
    /// 쌓인 바이트(줄 단위). 심장 박동 간격 동안 없으면 심장 박동 줄. 닫혔으면 None
    pub fn next(&self) -> Option<Vec<u8>> {
        let deadline = Instant::now() + self.hub.limits.heartbeat;
        let mut st = self.hub.st.lock().unwrap();
        loop {
            let q = st.clients.get_mut(&self.id)?;
            if q.closed {
                return None;
            }
            if !q.buf.is_empty() {
                q.beat = false;
                return Some(std::mem::take(&mut q.buf));
            }
            let now = Instant::now();
            if now >= deadline || std::mem::replace(&mut q.beat, false) {
                let mut hb = HEARTBEAT.as_bytes().to_vec();
                hb.push(b'\n');
                return Some(hb);
            }
            st = self.hub.cv.wait_timeout(st, deadline - now).unwrap().0;
        }
    }

    pub fn is_closed(&self) -> bool {
        self.hub.st.lock().unwrap().clients.get(&self.id).is_none_or(|q| q.closed)
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        let mut src = self.hub.life.lock().unwrap();
        let stop = {
            let mut st = self.hub.st.lock().unwrap();
            st.clients.remove(&self.id);
            let last = st.clients.is_empty() && st.running;
            if last {
                st.running = false;
                st.gen += 1;
            }
            last
        };
        if stop {
            src.stop();
        }
        self.hub.cv.notify_all();
    }
}

/// 디버그 재생 원천: 파일의 줄을 이벤트로 내보내고 덧붙는 줄을 100ms마다 따라 읽는다.
/// 처음 시작은 파일 처음부터, 다시 시작하면 그때의 파일 끝부터(D-M1 (가) — 앱 없던 동안의 줄은 보내지 않음)
pub struct ReplaySource {
    path: PathBuf,
    started_once: bool,
    stop: Option<Arc<AtomicBool>>,
}

impl ReplaySource {
    pub fn new(path: PathBuf) -> ReplaySource {
        ReplaySource { path, started_once: false, stop: None }
    }
}

impl Source for ReplaySource {
    fn start(&mut self, out: Publisher) {
        let from_end = std::mem::replace(&mut self.started_once, true);
        let stop = Arc::new(AtomicBool::new(false));
        self.stop = Some(stop.clone());
        let path = self.path.clone();
        let start_at = if from_end { std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) } else { 0 };
        std::thread::spawn(move || {
            let mut pos = start_at;
            let mut sp = LineSplitter::new(MAX_LINE);
            let mut chunk = vec![0u8; 64 * 1024];
            while !stop.load(Ordering::SeqCst) {
                if let Ok(mut f) = std::fs::File::open(&path) {
                    if f.seek(SeekFrom::Start(pos)).is_ok() {
                        while let Ok(n) = f.read(&mut chunk) {
                            if n == 0 || stop.load(Ordering::SeqCst) {
                                break;
                            }
                            pos += n as u64;
                            for l in sp.push(&chunk[..n]) {
                                if let Some(e) = event_line(&l) {
                                    if !out.publish(&e) {
                                        return;
                                    }
                                } else if let crate::core::net_client::Msg::ProcName { pid, name } = crate::core::net_client::classify(&l) {
                                    // [NET-12] 디버그 재생의 이름 줄(P37): 앱과 같은 엄격 분류를 거쳐 수집기 꼴로 다시 만듦
                                    if let Some(x) = proc_name_line(pid, &name) {
                                        if !out.publish(&x) {
                                            return;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        });
    }

    fn stop(&mut self) {
        if let Some(s) = self.stop.take() {
            s.store(true, Ordering::SeqCst);
        }
    }
}

/// [NET-3c] 디버그 시험 원천(`--panic-test`): 앱이 붙어 시작되면 패닉한다(C21). 릴리스 빌드에는 없다(C20)
#[cfg(debug_assertions)]
pub struct PanicSource;

#[cfg(debug_assertions)]
impl Source for PanicSource {
    fn start(&mut self, _out: Publisher) {
        panic!("시험 원천 패닉");
    }

    fn stop(&mut self) {}
}
