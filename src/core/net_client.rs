//! [NET-4] 앱 쪽 수집기 클라이언트 — 판정·줄 해석(OS를 부르지 않는다. 열기·OS 사실·실행 스레드는 `net_client_win`).
//! 사례 docs/ai/net4-cases.md A1~A6·A10~A14·A18~A20, net-cases N1·N11·N12. 결정 D7 (다)·D8 (가)·D-A1·D-A4~D-A7·D-A9.
//! - 대상: 릴리스 빌드는 늘 릴리스 이름(환경 변수·인자를 보지 않는다 — A18·N13). 디버그 빌드만 `SUMUN_TEST_COLLECTOR_PIPE`의
//!   시험 이름(`\\.\pipe\sumun-` + 글자·숫자·`-` 1~64자, 릴리스 이름 아님)을 받고, 그 밖 값은 거부(A19·D-A9).
//! - 판정: 릴리스 = 서비스 RUNNING ∧ 서버 PID = 서비스 PID ∧ 파이프 주인 ∈ {LOCAL SERVICE, 서비스 SID} ∧ 서버 실행 파일 = 앱 옆
//!   `sumun-collector.exe`와 같은 파일(D7 (다)·D-A1~D-A3). 디버그 = 서버 실행 파일이 같은 파일(D8 — A20). 사실 하나라도 못 얻으면 거부(A5).
//! - 줄: 한 줄 상한 1MiB — 넘거나 UTF-8이 아니면 그 줄만 버리고 센다(D-A7). 첫 줄은 정확한 판 줄이어야 하고(A12), 이상한 줄은 버린다(A11).
//! - 상태 문구는 고정 글자뿐(서버가 보낸 글자·오류 번호를 되비추지 않는다 — N1·D-A4).
use crate::core::collector::{HEARTBEAT, HELLO, RELEASE_PIPE};
use crate::core::netconn::RawEvent;
use crate::core::service::{LOCAL_SERVICE, SERVICE_SID};
use serde::de::{self, Deserializer, MapAccess, Visitor};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fmt;
use std::time::Duration;

/// 한 줄 상한(수집기 최대 줄보다 넉넉히 — K9)
pub const MAX_LINE: usize = 1 << 20;
/// 마지막 바이트 뒤 이만큼 조용하면 멈춘 것으로 본다(심장 박동은 1초마다 — D-A6)
pub const STALL: Duration = Duration::from_secs(5);
/// 다시 붙기 간격(A15 — 1분에 60번 이하)
pub const RETRY: Duration = Duration::from_secs(1);
/// 디버그 빌드만 읽는 시험 파이프 환경 변수(D8 — NET-T 계약)
pub const TEST_PIPE_ENV: &str = "SUMUN_TEST_COLLECTOR_PIPE";

const DEBUG_HEAD: &str = r"\\.\pipe\sumun-";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NetState {
    Connected,
    NoCollector,
    VerifyFailed,
    VersionMismatch,
    StartFailed,
    Busy,
}

impl NetState {
    /// 고정 문구(D-A4 — 앞 셋은 NET-T 계약)
    pub fn text(self) -> &'static str {
        match self {
            NetState::Connected => "연결됨",
            NetState::NoCollector => "수집기 없음",
            NetState::VerifyFailed => "수집기 확인 실패",
            NetState::VersionMismatch => "수집기 판이 다름",
            NetState::StartFailed => "수집기 시작 못함",
            NetState::Busy => "수집기 바쁨",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// 릴리스 이름 — 진짜 서비스 판정(D7)
    Release,
    /// 디버그 시험 이름 — 앱 옆 수집기 판정(D8)
    Debug(String),
    /// 받지 않는 시험 값 — 열지 않고 "수집기 확인 실패"(D-A9)
    Rejected,
}

impl Target {
    pub fn pipe(&self) -> Option<&str> {
        match self {
            Target::Release => Some(RELEASE_PIPE),
            Target::Debug(p) => Some(p),
            Target::Rejected => None,
        }
    }
}

/// 붙을 대상. `debug`는 `cfg!(debug_assertions)`를 넘긴다 — 릴리스는 `env`를 보지 않는다
pub fn target(debug: bool, env: Option<&OsStr>) -> Target {
    if !debug {
        return Target::Release;
    }
    let Some(v) = env else { return Target::Release };
    let Some(s) = v.to_str() else { return Target::Rejected };
    let ok = s.strip_prefix(DEBUG_HEAD).is_some_and(|rest| (1..=64).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
    if !ok || s.eq_ignore_ascii_case(RELEASE_PIPE) {
        return Target::Rejected;
    }
    Target::Debug(s.to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Service {
    /// 1060
    NotInstalled,
    Stopped,
    /// 시작·멈춤 중
    Pending,
    Running(u32),
    /// 질문 실패(오류 번호)
    Unknown(u32),
}

/// 연 파이프에 대해 OS에 물은 사실(연 **뒤에** 묻는다 — A4)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Facts {
    pub service: Service,
    pub server_pid: Result<u32, u32>,
    pub owner: Result<String, u32>,
    pub same_file: Result<bool, u32>,
}

/// 진짜 수집기인가(못 얻은 사실은 거부 — A5)
pub fn judge(target: &Target, f: &Facts) -> bool {
    let Ok(pid) = f.server_pid else { return false };
    if matches!(pid, 0 | 4 | 65279) || f.same_file != Ok(true) {
        return false;
    }
    match target {
        Target::Rejected => false,
        Target::Debug(_) => true,
        Target::Release => {
            f.service == Service::Running(pid) && matches!(&f.owner, Ok(o) if o == LOCAL_SERVICE || o == SERVICE_SID)
        }
    }
}

/// 열지 못했을 때의 상태(A14·D-A5): 없음 2 → 수집기 없음, 바쁨 231 → 서비스가 돌 때만 "바쁨"(서비스가 없는데 바쁨이면 남이 쥔 것), 그 밖 → 확인 실패
pub fn closed_state(target: &Target, service: Service, open_err: u32) -> NetState {
    match (target, open_err) {
        (Target::Rejected, _) => NetState::VerifyFailed,
        (_, 2) => NetState::NoCollector,
        (Target::Debug(_), 231) => NetState::Busy,
        (Target::Release, 231) if matches!(service, Service::Running(_) | Service::Pending) => NetState::Busy,
        _ => NetState::VerifyFailed,
    }
}

/// 바이트 → 줄(상한·UTF-8). 넘친 줄은 줄 끝까지 건너뛴다
#[derive(Default)]
pub struct LineReader {
    buf: Vec<u8>,
    skipping: bool,
    dropped: u64,
}

impl LineReader {
    pub fn new() -> LineReader {
        LineReader::default()
    }

    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        let mut rest = bytes;
        while let Some(i) = rest.iter().position(|&b| b == b'\n') {
            let part = &rest[..i];
            if self.skipping {
                self.skipping = false;
            } else if self.buf.len() + part.len() > MAX_LINE {
                self.dropped += 1;
            } else {
                self.buf.extend_from_slice(part);
                match String::from_utf8(std::mem::take(&mut self.buf)) {
                    Ok(s) => out.push(s),
                    Err(_) => self.dropped += 1,
                }
            }
            self.buf.clear();
            rest = &rest[i + 1..];
        }
        if !self.skipping {
            if self.buf.len() + rest.len() > MAX_LINE {
                self.dropped += 1;
                self.skipping = true;
                self.buf = Vec::new();
            } else {
                self.buf.extend_from_slice(rest);
            }
        }
        out
    }

    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    pub fn buffered(&self) -> usize {
        self.buf.len()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Msg {
    Hello,
    Heartbeat,
    Event(RawEvent),
    Status { lost: u64, unowned: u64 },
    StartFailed(u32),
    /// [NET-12] 목록 이름 줄(D-P1 (가))
    ProcName { pid: u32, name: String },
    Bad,
}

// 같은 키가 두 번 오면 거부하는 글자 맵(A11 — 뒤 값이 이기는 꼴을 받지 않는다)
struct NoDup(BTreeMap<String, String>);

impl<'de> Deserialize<'de> for NoDup {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<NoDup, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = NoDup;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("글자 맵")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<NoDup, A::Error> {
                let mut m = BTreeMap::new();
                while let Some((k, v)) = a.next_entry::<String, String>()? {
                    if m.insert(k, v).is_some() {
                        return Err(de::Error::custom("같은 키"));
                    }
                }
                Ok(NoDup(m))
            }
        }
        d.deserialize_map(V)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EventLine {
    provider: String,
    id: u32,
    header_pid: u32,
    data: NoDup,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusLine {
    lost: u64,
    unowned: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FailedLine {
    collector_error: String,
    code: u32,
}

// [NET-12] 목록 이름 줄 `{"proc_name":{"pid":N,"name":"…"}}` — 두 겹 모두 모르는 칸·같은 키 거부(P36)
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProcNameBody {
    pid: u32,
    name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProcNameLine {
    proc_name: ProcNameBody,
}

/// 한 줄 → 메시지. 판 줄·심장 박동은 바이트가 정확히 같을 때만, 나머지는 꼴이 정확할 때만
pub fn classify(line: &str) -> Msg {
    if line == HELLO {
        return Msg::Hello;
    }
    if line == HEARTBEAT {
        return Msg::Heartbeat;
    }
    if let Ok(e) = serde_json::from_str::<EventLine>(line) {
        return Msg::Event(RawEvent { provider: e.provider, id: e.id, header_pid: e.header_pid, data: e.data.0 });
    }
    if let Ok(s) = serde_json::from_str::<StatusLine>(line) {
        return Msg::Status { lost: s.lost, unowned: s.unowned };
    }
    if let Ok(f) = serde_json::from_str::<FailedLine>(line) {
        if f.collector_error == "start" {
            return Msg::StartFailed(f.code);
        }
    }
    // [NET-12] PID 0·4(커널 — 고정 "System")·빈 이름은 수집기가 보내지 않는 꼴이라 버린 줄
    if let Ok(p) = serde_json::from_str::<ProcNameLine>(line) {
        let ProcNameBody { pid, name } = p.proc_name;
        if pid != 0 && pid != 4 && !name.is_empty() {
            return Msg::ProcName { pid, name };
        }
    }
    Msg::Bad
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// 판 줄 — 연결됨
    Hello,
    Ignore,
    Event(RawEvent),
    Status { lost: u64, unowned: u64 },
    StartFailed(u32),
    /// [NET-12] 목록 이름
    ProcName { pid: u32, name: String },
    /// 그 줄만 버리고 센다
    Drop,
    /// 첫 줄이 정확한 판 줄이 아님 — 끊는다
    Mismatch,
}

/// 연결 하나의 줄 차례
#[derive(Default)]
pub struct Session {
    hello: bool,
}

impl Session {
    pub fn new() -> Session {
        Session::default()
    }

    pub fn take(&mut self, m: Msg) -> Step {
        if !self.hello {
            if m == Msg::Hello {
                self.hello = true;
                return Step::Hello;
            }
            return Step::Mismatch;
        }
        match m {
            Msg::Hello | Msg::Bad => Step::Drop,
            Msg::Heartbeat => Step::Ignore,
            Msg::Event(e) => Step::Event(e),
            Msg::Status { lost, unowned } => Step::Status { lost, unowned },
            Msg::StartFailed(c) => Step::StartFailed(c),
            Msg::ProcName { pid, name } => Step::ProcName { pid, name },
        }
    }
}
