//! [NET-3e] 지난 ETW 세션 이름 기록(OS를 부르지 않는다 — 저장소는 `Store`, 세션 멈춤은 `Tracer`).
//! 사례 docs/ai/net3e-cases.md R3·R5~R15, net3c-cases C8·C14~C17·C19, net3b-cases B16·B20·B22. 결정 D-B5 (다)·D-C5~D-C7·D-R1~D-R3·D-R6.
//! - 장소: 서비스 Parameters 키의 값 하나(REG_MULTI_SZ, D-C4 (나)·D-R6). 키는 설치기가 만든다 — 여기서는 만들지 않고 다른 곳으로 물러나지 않는다(R3·R5).
//! - 해석: 형·모양·크기·이름이 하나라도 정한 꼴이 아니면 **값 전체를 믿지 않는다**(멈춤 0, 빈 목록으로 덮어씀 — D-R1). 읽기 오류는 덮어쓰지 않는다(R9).
//! - 차례: 이름을 먼저 적고 세션을 만든다(R11). 멈춤이 성공했거나 이미 없을 때(4201)만 뺀다(C8). 상태가 바뀔 때마다 값 하나 쓰기, Flush 없음(R12·D-R2).
//! - 정리: 기록된 이름만, 지금 도는 세션은 빼고(R15·C17). 우리 이름을 흉내 낸 남의 세션은 멈출 수 있다(D-C7 (가) — R16).

/// 서비스 Parameters 키(HKLM 아래)
pub const SERVICE_PARAMETERS: &str = r"SYSTEM\CurrentControlSet\Services\sumun-collector\Parameters";
pub const VALUE_NAME: &str = "LastSessions";
/// D-C6 (가): 남은 이름이 이만큼이면 새 세션을 만들지 않는다
pub const MAX_NAMES: usize = 16;
/// 값 크기 상한(바이트) — 넘으면 본문을 믿지 않는다(R8)
pub const MAX_BYTES: usize = 4096;
pub const REG_MULTI_SZ: u32 = 7;
/// 시작 못함 번호(`start_failed_line`) — Win32 오류 번호와 겹치지 않게 고객 비트(0x2000_0000)
pub const CODE_UNREADABLE: u32 = 0x2000_0001;
pub const CODE_UNWRITABLE: u32 = 0x2000_0002;
pub const CODE_FULL: u32 = 0x2000_0003;
/// [NET-3f] 기록 키 권한이 틀림(F20)
pub const CODE_KEY_UNSAFE: u32 = 0x2000_0004;
/// [NET-3f] 기록 키 권한을 확인하지 못함(보안 설명자를 못 읽음·흉내 중 — D-F8·F18)
pub const CODE_KEY_UNVERIFIED: u32 = 0x2000_0005;

const RELEASE_HEAD: &str = "sumun-collector-";
const DEBUG_HEAD: &str = "sumun-collector-dbg-";

/// `route::trace_name`이 만드는 꼴만: `<앞머리><0으로 시작 안 하는 십진 u32>-<소문자 16진 8자>`. 디버그·릴리스는 서로의 이름을 받지 않는다(B22)
/// [NET-5c] 릴리스 빌드에서는 `debug`를 보지 않고 늘 릴리스 꼴만(제품의 `debug`는 늘 `cfg!(debug_assertions)` — 동작은 같고,
/// 디버그 앞머리 글자가 릴리스 실행 파일에 들어가지 않는다: net5-cases I30 — 도우미 릴리스에 `sumun-collector-dbg` 0)
pub fn is_session_name(s: &str, debug: bool) -> bool {
    let head = if debug && cfg!(debug_assertions) { DEBUG_HEAD } else { RELEASE_HEAD };
    let Some(rest) = s.strip_prefix(head) else { return false };
    let Some((pid, tail)) = rest.split_once('-') else { return false };
    let pid_ok = (1..=10).contains(&pid.len()) && pid.bytes().all(|b| b.is_ascii_digit()) && !pid.starts_with('0') && pid.parse::<u32>().is_ok();
    let tail_ok = tail.len() == 8 && tail.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    pid_ok && tail_ok
}

/// 레지스트리 값 → 멈출 이름 목록. Err = 값 전체를 믿지 않음
pub fn parse_value(ty: u32, bytes: &[u8], debug: bool) -> Result<Vec<String>, ()> {
    if ty != REG_MULTI_SZ || bytes.len() > MAX_BYTES || !bytes.len().is_multiple_of(2) {
        return Err(());
    }
    let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
    // 빈 목록: 길이 0, NUL 하나, NUL 둘
    if units.iter().all(|&u| u == 0) && units.len() <= 2 {
        return Ok(Vec::new());
    }
    let n = units.len();
    if n < 2 || units[n - 1] != 0 || units[n - 2] != 0 {
        return Err(());
    }
    let body = &units[..n - 2];
    let mut out: Vec<String> = Vec::new();
    let mut count = 0;
    for piece in body.split(|&u| u == 0) {
        count += 1;
        if piece.is_empty() || count > MAX_NAMES {
            return Err(());
        }
        let s = String::from_utf16(piece).map_err(|_| ())?;
        if !is_session_name(&s, debug) {
            return Err(());
        }
        if !out.contains(&s) {
            out.push(s);
        }
    }
    Ok(out)
}

/// 이름 목록 → REG_MULTI_SZ 바이트(빈 목록은 NUL 하나)
pub fn encode_value(names: &[String]) -> Vec<u8> {
    let mut u: Vec<u16> = Vec::new();
    for n in names {
        u.extend(n.encode_utf16());
        u.push(0);
    }
    u.push(0);
    u.iter().flat_map(|c| c.to_le_bytes()).collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    /// 키는 있고 값이 없음(첫 시작)
    Missing,
    Data(u32, Vec<u8>),
    /// 상한을 넘음 — 본문을 읽지 않았다
    TooBig,
}

/// 기록 저장소. `read`의 Err는 읽지 못함(키 없음·거부·지워짐 등 — 오류 번호)
pub trait Store: Send {
    fn read(&mut self) -> Result<Value, u32>;
    fn write(&mut self, bytes: &[u8]) -> Result<(), u32>;
    /// [NET-3f] 저장소 자리의 권한 확인. Err = 시작 못함 번호(`CODE_KEY_UNSAFE`·`CODE_KEY_UNVERIFIED`·`CODE_UNREADABLE`). 메모리 저장소는 확인할 것이 없다
    fn check(&mut self) -> Result<(), u32> {
        Ok(())
    }
    /// [NET-5f] 같은 확인 안에서 SCM 서비스 SD 판정이 먼저 통과한 뒤의 확인(`SvcChecked`가 부름). 기본은 `check`와 같다
    fn check_after_service_sd(&mut self) -> Result<(), u32> {
        self.check()
    }
}

/// 메모리 저장소(디버그 `--etw` — D-R3 (가), 시험)
#[derive(Default)]
pub struct MemStore(Option<Vec<u8>>);

impl MemStore {
    pub fn new() -> MemStore {
        MemStore(None)
    }
}

impl Store for MemStore {
    fn read(&mut self) -> Result<Value, u32> {
        Ok(match &self.0 {
            None => Value::Missing,
            Some(b) => Value::Data(REG_MULTI_SZ, b.clone()),
        })
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), u32> {
        self.0 = Some(bytes.to_vec());
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopResult {
    Stopped,
    /// 이미 없음(4201) — 오류로 세지 않는다
    Gone,
    Failed(u32),
}

/// 세션 멈추기(실제는 `etw::EtwTracer`)
pub trait Tracer {
    fn stop(&mut self, name: &str) -> StopResult;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartOutcome {
    Started,
    /// 세션을 만들지 못함(183 = 같은 이름의 남의 세션 포함) — 멈추지 않는다(R13)
    NotCreated(u32),
    /// 세션은 만들었으나 그 뒤 실패 — 멈춘다
    CreatedThenFailed(u32),
}

pub struct Record {
    store: Box<dyn Store>,
    debug: bool,
    names: Vec<String>,
    loaded: bool,
    /// 지금 도는 세션(정리 대상 아님 — R15)
    current: Option<String>,
}

impl Record {
    pub fn new(store: Box<dyn Store>, debug: bool) -> Record {
        Record { store, debug, names: Vec::new(), loaded: false, current: None }
    }

    pub fn names(&self) -> &[String] {
        &self.names
    }

    pub fn is_loaded(&self) -> bool {
        self.loaded
    }

    fn save(&mut self) -> Result<(), u32> {
        let bytes = encode_value(&self.names);
        self.store.write(&bytes)
    }

    /// [NET-3f] 키 권한을 확인한 뒤 저장소에서 읽는다. 확인이 틀리면 읽기·쓰기 0(F15 ⓐ).
    /// 읽지 못하면 `CODE_UNREADABLE`(덮어쓰지 않음 — R9), 믿을 수 없으면 빈 목록으로 덮어씀(D-R1)
    pub fn load(&mut self) -> Result<(), u32> {
        self.store.check()?;
        self.read_names()
    }

    fn read_names(&mut self) -> Result<(), u32> {
        let parsed = match self.store.read() {
            Err(_) => return Err(CODE_UNREADABLE),
            Ok(Value::Missing) => Ok(Vec::new()),
            Ok(Value::Data(ty, b)) => parse_value(ty, &b, self.debug),
            Ok(Value::TooBig) => Err(()),
        };
        match parsed {
            Ok(names) => self.names = names,
            Err(()) => {
                self.names.clear();
                self.save().map_err(|_| CODE_UNWRITABLE)?;
            }
        }
        self.loaded = true;
        Ok(())
    }

    fn remove(&mut self, name: &str) {
        if let Some(i) = self.names.iter().position(|n| n == name) {
            self.names.remove(i);
            // 쓰기 실패여도 다음 정리에서 다시 멈춘다(이미 없으면 4201로 빠짐 — R14)
            let _ = self.save();
        }
    }

    /// 기록된 이름(지금 도는 세션 빼고)을 멈춘다. `give_up()`이 참이면 남은 것은 시도하지 않고 기록에 둔다(R15)
    pub fn cleanup(&mut self, t: &mut dyn Tracer, give_up: &dyn Fn() -> bool) {
        let list: Vec<String> = self.names.iter().filter(|n| Some(*n) != self.current.as_ref()).cloned().collect();
        for n in list {
            if give_up() {
                break;
            }
            match t.stop(&n) {
                StopResult::Stopped | StopResult::Gone => self.remove(&n),
                StopResult::Failed(_) => {}
            }
        }
    }

    /// 새 세션 `name`을 연다: 키 권한 확인(매번 — D-F4) → (안 읽었으면 읽고) 남은 것 정리 → 상한 확인 → 이름 적기 → `f()`(세션 만들기). Err = 시작 못함 번호
    pub fn start(&mut self, t: &mut dyn Tracer, name: &str, f: &mut dyn FnMut() -> StartOutcome) -> Result<(), u32> {
        self.store.check()?;
        if !self.loaded {
            self.read_names()?;
        }
        self.cleanup(t, &|| false);
        if self.names.len() >= MAX_NAMES {
            return Err(CODE_FULL);
        }
        self.names.push(name.to_string());
        if self.save().is_err() {
            self.names.pop();
            return Err(CODE_UNWRITABLE);
        }
        match f() {
            StartOutcome::Started => {
                self.current = Some(name.to_string());
                Ok(())
            }
            StartOutcome::NotCreated(code) => {
                self.remove(name);
                Err(code)
            }
            StartOutcome::CreatedThenFailed(code) => {
                self.end(t, name);
                Err(code)
            }
        }
    }

    /// 세션을 멈추고 결과대로 뺀다(멈추지 못하면 남음 — 다음 정리 대상)
    pub fn end(&mut self, t: &mut dyn Tracer, name: &str) {
        if self.current.as_deref() == Some(name) {
            self.current = None;
        }
        match t.stop(name) {
            StopResult::Stopped | StopResult::Gone => self.remove(name),
            StopResult::Failed(_) => {}
        }
    }
}
