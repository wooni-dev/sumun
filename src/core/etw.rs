//! [NET-3b] 실제 ETW 원천(Windows) — docs/ai/net3b-cases.md. 허브가 앱이 붙을 때 start, 모두 떠나면 stop을 부른다(D5).
//! - 세션 이름은 실행마다 새 꼬리(`route::trace_name` — 남의 세션과 겹치지 않음, 디버그 앞머리 따로 — B16 ⓐ·B22). 이미 있으면 시작 못함(남의 세션을 쓰지도 멈추지도 않음).
//!   멈출 수 있는 것은 **기록된 이름**뿐(D-B5 (다)). [NET-3e] 이름은 세션을 만들기 **전에** 기록(`trace_record::Record`)에 적는다 —
//!   서비스는 Parameters 값이라 죽은 뒤에도 다음 시작이 치운다(B20), 디버그 `--etw`는 메모리(D-R3 (가)).
//! - 공급자 셋(NET-1b와 같은 키워드), 실시간 소비(파일 0 — N38). 공급자는 GUID로 가린다(같은 이름 다른 GUID 0 — B17).
//! - 내용: 매니페스트 설명(TDH)만 쓴다 — 자기 설명형(TraceLogging)·문자열 전용·옛 형식 이벤트는 버린다(가짜 DNS-Client 이벤트가 설명 캐시를 더럽히지 않게 — B11).
//!   바이트는 `etw_decode::decode`(믿지 않음), 칸은 `route::keep_fields`(목록만 — B12·B15), 계정은 `route::Owners`(모르면 안 보냄 — D-B1·D-B2).
//! - 시작 실패는 붙은 앱에 `start_failed_line` 한 줄(B21). 2초마다 놓친 수(세션 통계)·계정 모름 수가 바뀌면 `status_line`(B14).
//! - 콜백에서 패닉하면 그 이벤트만 버린다(FFI 밖으로 풀지 않음 — 수집기가 죽으면 세션이 남는다, H14).
//! - [NET-3h] 계정 출처: 판정 층 `owner::Tracker`(세션 길 — docs/ai/net3d-cases.md). 콜백은 OS에 묻지 않는다 —
//!   `resolver` 스레드가 Tracker가 원하는 표(프로세스 목록·세션 표·서비스 표)를 조회해 통로로 보내고, 콜백은 다음 이벤트 때 받는다(D-U13).
//!   세션을 켠 **뒤** 처음 목록(D-U2), 놓친 수가 늘면 기억을 버림(D-U3). 판정은 칸 거르기 전 data(SessionID)로, 내보낼 때 `keep_fields`(U24).
//! - [NET-8] 목록에 실행 파일 이름도 읽어(`proc_snapshot_named`) 판정한 PID의 이름을 `proc_name_line`으로 그 주인에게, 이벤트 줄보다 먼저 보낸다.

/// 조회 결과(resolver → 콜백)
enum Facts {
    Snapshot(i64, Vec<(ProcFact, Option<String>)>),
    Sessions(i64, Vec<SessionFact>),
    Services(i64, Vec<ServiceFact>),
    Lost,
}
/// resolver가 표를 보는 간격
const RESOLVE_EVERY: Duration = Duration::from_millis(100);
use crate::core::collector::{proc_name_line, raw_event_line, Publisher, Source};
use crate::core::etw_decode::{decode, in_type, InType, Len, Prop};
use crate::core::netconn::RawEvent;
use crate::core::owner::{ProcFact, ServiceFact, SessionFact, Tracker, Want};
use crate::core::owner_win;
use crate::core::route::{keep_fields, start_failed_line, status_line, trace_name, DNS, KN, KP};
use std::sync::mpsc::{channel, Receiver, Sender};
use crate::core::trace_record::{MemStore, Record, StartOutcome, StopResult, Tracer};
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use windows_sys::core::GUID;
use windows_sys::Win32::Foundation::{GetLastError, ERROR_SUCCESS, ERROR_WMI_INSTANCE_NOT_FOUND};
use windows_sys::Win32::System::Diagnostics::Etw::{
    CloseTrace, ControlTraceW, EnableTraceEx2, OpenTraceW, ProcessTrace, StartTraceW, TdhGetEventInformation, CONTROLTRACE_HANDLE, DecodingSourceXMLFile,
    EVENT_CONTROL_CODE_ENABLE_PROVIDER, EVENT_HEADER_EXTENDED_DATA_ITEM, EVENT_HEADER_EXT_TYPE_EVENT_SCHEMA_TL, EVENT_HEADER_FLAG_32_BIT_HEADER,
    EVENT_HEADER_FLAG_CLASSIC_HEADER, EVENT_HEADER_FLAG_STRING_ONLY, EVENT_HEADER_FLAG_TRACE_MESSAGE, EVENT_PROPERTY_INFO, EVENT_RECORD, EVENT_TRACE_CONTROL_QUERY,
    EVENT_TRACE_CONTROL_STOP, EVENT_TRACE_LOGFILEW, EVENT_TRACE_PROPERTIES, EVENT_TRACE_REAL_TIME_MODE, PROCESS_TRACE_MODE_EVENT_RECORD,
    PROCESS_TRACE_MODE_REAL_TIME, PROCESSTRACE_HANDLE, PropertyParamCount, PropertyParamFixedCount, PropertyParamLength, PropertyStruct, TRACE_EVENT_INFO,
    TRACE_LEVEL_VERBOSE, WNODE_FLAG_TRACED_GUID,
};

const KN_GUID: GUID = GUID::from_u128(0x7dd42a49_5329_4832_8dfd_43d979153a88);
const DNS_GUID: GUID = GUID::from_u128(0x1c95126e_7eea_49a9_a3fe_a378b03ddb4d);
const KP_GUID: GUID = GUID::from_u128(0x22fb2cd6_0e7b_422b_a0c7_2fad1fd0e716);
/// 세션 이름 공간(UTF-16 글자)
const NAME_CHARS: usize = 128;
/// 한 이벤트 설명의 칸 수 상한(넘으면 버림)
const MAX_PROPS: usize = 64;
/// 놓친 수를 확인하는 간격
const STATUS_EVERY: Duration = Duration::from_secs(2);
/// 시작 실패 때 오류 번호를 못 얻으면
const UNKNOWN_ERROR: u32 = 0xFFFF_FFFF;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn same(a: &GUID, b: &GUID) -> bool {
    a.data1 == b.data1 && a.data2 == b.data2 && a.data3 == b.data3 && a.data4 == b.data4
}

// 공급자 GUID → 정한 이름(목록 밖은 None)
fn provider_name(g: &GUID) -> Option<&'static str> {
    if same(g, &KN_GUID) {
        Some(KN)
    } else if same(g, &DNS_GUID) {
        Some(DNS)
    } else if same(g, &KP_GUID) {
        Some(KP)
    } else {
        None
    }
}

// 이름 공간을 붙인 EVENT_TRACE_PROPERTIES
#[repr(C)]
struct Props {
    p: EVENT_TRACE_PROPERTIES,
    name: [u16; NAME_CHARS],
    file: [u16; 4],
}

fn props() -> Box<Props> {
    let mut b: Box<Props> = Box::new(unsafe { std::mem::zeroed() });
    b.p.Wnode.BufferSize = std::mem::size_of::<Props>() as u32;
    b.p.Wnode.Flags = WNODE_FLAG_TRACED_GUID;
    // 2 = 시스템 시각(FILETIME) — 프로세스 생성 시각과 같은 시계(NET-3d가 계정을 배울 때)
    b.p.Wnode.ClientContext = 2;
    b.p.LoggerNameOffset = std::mem::size_of::<EVENT_TRACE_PROPERTIES>() as u32;
    b.p.LogFileNameOffset = (std::mem::size_of::<EVENT_TRACE_PROPERTIES>() + NAME_CHARS * 2) as u32;
    b
}

fn control(name: &str, code: u32) -> Option<Box<Props>> {
    let w = wide(name);
    let mut p = props();
    let r = unsafe { ControlTraceW(CONTROLTRACE_HANDLE { Value: 0 }, w.as_ptr(), &mut p.p, code) };
    (r == ERROR_SUCCESS).then_some(p)
}

/// [NET-5c] 이름으로 세션 멈춤(등록 도우미가 제거 때 — I26 규칙을 지난 이름만). 반환은 Win32 오류 번호
pub fn stop_session(name: &str) -> u32 {
    control_code(name, EVENT_TRACE_CONTROL_STOP)
}

fn control_code(name: &str, code: u32) -> u32 {
    let w = wide(name);
    let mut p = props();
    unsafe { ControlTraceW(CONTROLTRACE_HANDLE { Value: 0 }, w.as_ptr(), &mut p.p, code) }
}

// 실시간 소비 콜백이 쓰는 것(ProcessTrace 스레드만 만짐)
struct Ctx {
    out: Publisher,
    tracker: Tracker,
    facts: Receiver<Facts>,
    want: Arc<Mutex<Want>>,
    unowned: Arc<AtomicU64>,
    schema: HashMap<(u128, u16, u8), Option<Vec<Prop>>>,
}

fn guid_u128(g: &GUID) -> u128 {
    ((g.data1 as u128) << 96) | ((g.data2 as u128) << 80) | ((g.data3 as u128) << 64) | u64::from_be_bytes(g.data4) as u128
}

// 매니페스트로 해석되는 이벤트인가(자기 설명형·문자열 전용·옛 형식이면 아니다)
unsafe fn manifest_event(r: &EVENT_RECORD) -> bool {
    let f = r.EventHeader.Flags as u32;
    if f & (EVENT_HEADER_FLAG_STRING_ONLY | EVENT_HEADER_FLAG_TRACE_MESSAGE | EVENT_HEADER_FLAG_CLASSIC_HEADER) != 0 {
        return false;
    }
    if r.ExtendedDataCount > 0 {
        if r.ExtendedData.is_null() {
            return false;
        }
        for i in 0..r.ExtendedDataCount as usize {
            let x: &EVENT_HEADER_EXTENDED_DATA_ITEM = &*r.ExtendedData.add(i);
            if x.ExtType as u32 == EVENT_HEADER_EXT_TYPE_EVENT_SCHEMA_TL {
                return false;
            }
        }
    }
    true
}

// TDH 설명 → Prop 목록. 매니페스트가 아니거나 구조·배열이 처음 칸부터 있으면 None, 중간부터면 그 앞까지
unsafe fn schema(rec: *const EVENT_RECORD) -> Option<Vec<Prop>> {
    let mut size = 0u32;
    let r = TdhGetEventInformation(rec, 0, std::ptr::null(), std::ptr::null_mut(), &mut size);
    // 122 = ERROR_INSUFFICIENT_BUFFER
    if r != 122 || size == 0 || size > 1 << 20 {
        return None;
    }
    let mut buf: Vec<u64> = vec![0; (size as usize).div_ceil(8)];
    let info = buf.as_mut_ptr() as *mut TRACE_EVENT_INFO;
    if TdhGetEventInformation(rec, 0, std::ptr::null(), info, &mut size) != ERROR_SUCCESS {
        return None;
    }
    if (*info).DecodingSource != DecodingSourceXMLFile {
        return None;
    }
    let total = (size as usize).min(buf.len() * 8);
    let bytes = std::slice::from_raw_parts(buf.as_ptr() as *const u8, total);
    let count = (*info).TopLevelPropertyCount as usize;
    if count > MAX_PROPS {
        return None;
    }
    let arr = std::ptr::addr_of!((*info).EventPropertyInfoArray) as *const EVENT_PROPERTY_INFO;
    let arr_off = arr as usize - info as usize;
    if arr_off + count * std::mem::size_of::<EVENT_PROPERTY_INFO>() > bytes.len() {
        return None;
    }
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let e = &*arr.add(i);
        let flags = e.Flags;
        // 구조·배열은 해석하지 않는다(보내는 칸에는 없음) — 거기서 멈춘다
        if flags & (PropertyStruct | PropertyParamCount | PropertyParamFixedCount) != 0 || e.Anonymous2.count > 1 {
            break;
        }
        let Some(name) = utf16_at(bytes, e.NameOffset as usize) else { break };
        let ty = in_type(e.Anonymous1.nonStructType.InType);
        let len = if flags & PropertyParamLength != 0 {
            let j = e.Anonymous3.lengthPropertyIndex as usize;
            if j >= i {
                break;
            }
            Len::FromProp(j)
        } else if e.Anonymous3.length > 0 && matches!(ty, InType::Utf16 | InType::Ansi | InType::Binary) {
            Len::Fixed(e.Anonymous3.length as u32)
        } else {
            Len::Natural
        };
        out.push(Prop { name, ty, len });
    }
    Some(out)
}

// 설명 버퍼 안의 NUL로 끝나는 UTF-16(256자 상한)
fn utf16_at(bytes: &[u8], off: usize) -> Option<String> {
    let mut v = Vec::new();
    let mut i = off;
    loop {
        let b = bytes.get(i..i.checked_add(2)?)?;
        let u = u16::from_le_bytes([b[0], b[1]]);
        if u == 0 {
            break;
        }
        if v.len() >= 256 {
            return None;
        }
        v.push(u);
        i += 2;
    }
    Some(String::from_utf16_lossy(&v))
}

unsafe fn handle(rec: *mut EVENT_RECORD) {
    let r = &*rec;
    if r.UserContext.is_null() {
        return;
    }
    let ctx = &mut *(r.UserContext as *mut Ctx);
    let h = &r.EventHeader;
    let id = h.EventDescriptor.Id;
    let Some(provider) = provider_name(&h.ProviderId) else { return };
    if keep_fields(provider, id as u32, Default::default()).is_none() || !manifest_event(r) {
        return;
    }
    let key = (guid_u128(&h.ProviderId), id, h.EventDescriptor.Version);
    let props = match ctx.schema.get(&key) {
        Some(p) => p.clone(),
        None => {
            let p = schema(rec);
            if ctx.schema.len() < 256 {
                ctx.schema.insert(key, p.clone());
            }
            p
        }
    };
    let Some(props) = props else { return };
    let ptr = if h.Flags as u32 & EVENT_HEADER_FLAG_32_BIT_HEADER != 0 { 4 } else { 8 };
    let data = if r.UserData.is_null() { &[][..] } else { std::slice::from_raw_parts(r.UserData as *const u8, r.UserDataLength as usize) };
    // 판정은 칸 거르기 전 data로(시작 이벤트의 SessionID — U7), 내보낼 때 칸 목록만(U24)
    let ev = RawEvent { provider: provider.to_string(), id: id as u32, header_pid: h.ProcessId, data: decode(&props, data, ptr) };
    let ts = h.TimeStamp;
    let mut outs = Vec::new();
    while let Ok(f) = ctx.facts.try_recv() {
        match f {
            Facts::Snapshot(at, list) => outs.extend(ctx.tracker.snapshot_named(at, list)),
            Facts::Sessions(at, list) => outs.extend(ctx.tracker.sessions(at, list)),
            Facts::Services(at, list) => outs.extend(ctx.tracker.services(at, list)),
            Facts::Lost => ctx.tracker.lost(),
        }
    }
    outs.extend(ctx.tracker.tick(ts));
    outs.extend(ctx.tracker.event(ev, ts));
    ctx.unowned.store(ctx.tracker.unknown(), Ordering::Relaxed);
    *ctx.want.lock().unwrap_or_else(|e| e.into_inner()) = ctx.tracker.wants(ts);
    // [NET-8] 목록 이름 줄을 먼저(그 PID의 묶였던 연결 줄보다 앞 — D-Y3), 판정 주인에게만(D-Y2)
    for (pid, name, owner) in ctx.tracker.take_names() {
        if let Some(line) = proc_name_line(pid, &name) {
            ctx.out.publish_to(&line, &owner);
        }
    }
    for (ev, owner) in outs {
        let Some(fields) = keep_fields(&ev.provider, ev.id, ev.data) else { continue };
        let ev = RawEvent { data: fields, ..ev };
        if let Some(line) = raw_event_line(&ev) {
            ctx.out.publish_to(&line, &owner);
        }
    }
}

// Tracker가 원하는 표를 조회해 콜백에 보낸다(콜백 밖 — D-U13). 조회 시각은 조회 시작 전(표는 그 뒤 상태)
fn resolver(want: Arc<Mutex<Want>>, tx: Sender<Facts>, stop: Arc<AtomicBool>) {
    while !stop.load(Ordering::SeqCst) {
        std::thread::sleep(RESOLVE_EVERY);
        let w = std::mem::take(&mut *want.lock().unwrap_or_else(|e| e.into_inner()));
        let mut sent = true;
        if w.snapshot {
            let at = owner_win::now();
            match owner_win::proc_snapshot_named() {
                Ok(list) => sent &= tx.send(Facts::Snapshot(at, list)).is_ok(),
                // 다시 요청은 콜백이 다음 이벤트 때 한다 — 실패가 이어져도 1초에 한 번
                Err(_) => std::thread::sleep(Duration::from_secs(1)),
            }
        }
        if w.sessions {
            let at = owner_win::now();
            sent &= tx.send(Facts::Sessions(at, owner_win::session_table())).is_ok();
        }
        if w.services {
            let at = owner_win::now();
            sent &= tx.send(Facts::Services(at, owner_win::service_table())).is_ok();
        }
        if !sent {
            break;
        }
    }
}

unsafe extern "system" fn on_event(rec: *mut EVENT_RECORD) {
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| unsafe { handle(rec) }));
}

struct Running {
    name: String,
    stop: Arc<AtomicBool>,
}

/// [NET-3e] 세션 멈추기: 0 → 멈춤, 4201(ERROR_WMI_INSTANCE_NOT_FOUND) → 이미 없음, 그 밖 → 실패(기록에 남김)
pub struct EtwTracer;

impl Tracer for EtwTracer {
    fn stop(&mut self, name: &str) -> StopResult {
        match control_code(name, EVENT_TRACE_CONTROL_STOP) {
            ERROR_SUCCESS => StopResult::Stopped,
            ERROR_WMI_INSTANCE_NOT_FOUND => StopResult::Gone,
            e => StopResult::Failed(e),
        }
    }
}

pub struct EtwSource {
    debug: bool,
    /// [NET-3e] 이 원천이 만든 세션 이름 기록 — 디버그는 메모리(D-R3 (가)), 서비스는 Parameters 값(`with_record`)
    record: Arc<Mutex<Record>>,
    cur: Option<Running>,
}

impl Default for EtwSource {
    fn default() -> EtwSource {
        EtwSource::new()
    }
}

impl EtwSource {
    /// 기록을 메모리에만(디버그 `--etw`)
    pub fn new() -> EtwSource {
        let debug = cfg!(debug_assertions);
        EtwSource::with_record(Arc::new(Mutex::new(Record::new(Box::new(MemStore::new()), debug))))
    }

    /// 기록을 함께 쓴다(서비스 — 시작 때 정리한 같은 기록)
    pub fn with_record(record: Arc<Mutex<Record>>) -> EtwSource {
        EtwSource { debug: cfg!(debug_assertions), record, cur: None }
    }
}

fn nonce() -> u32 {
    let mut x = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    let local = 0u8;
    x ^= (std::process::id() as u64) << 32;
    x ^= &local as *const u8 as u64;
    // splitmix64
    let mut z = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    (z ^ (z >> 31)) as u32
}

// 세션을 만들고 소비를 시작한다. 이름은 부르는 쪽이 미리 기록에 적었다(R11). 실패 뒤 멈춤은 기록(`Record::start`)이 한다
fn open(name: &str, out: &Publisher) -> Result<Running, StartOutcome> {
    let wname = wide(name);
    let mut p = props();
    p.p.LogFileMode = EVENT_TRACE_REAL_TIME_MODE;
    p.p.BufferSize = 64;
    p.p.MinimumBuffers = 8;
    p.p.MaximumBuffers = 64;
    p.p.FlushTimer = 1;
    let mut h = CONTROLTRACE_HANDLE { Value: 0 };
    let r = unsafe { StartTraceW(&mut h, wname.as_ptr(), &mut p.p) };
    if r != ERROR_SUCCESS {
        // 183 = 이미 있음: 남의 세션 — 쓰지도 멈추지도 않는다(B16 ⓐ·R13)
        return Err(StartOutcome::NotCreated(r));
    }
    for (g, kw) in [(&KN_GUID, 0x30u64), (&DNS_GUID, u64::MAX), (&KP_GUID, 0x10)] {
        let r = unsafe { EnableTraceEx2(h, g, EVENT_CONTROL_CODE_ENABLE_PROVIDER, TRACE_LEVEL_VERBOSE as u8, kw, 0, 0, std::ptr::null()) };
        if r != ERROR_SUCCESS {
            return Err(StartOutcome::CreatedThenFailed(r));
        }
    }
    let unowned = Arc::new(AtomicU64::new(0));
    let (tx, rx) = channel::<Facts>();
    let tracker = Tracker::new();
    let want = Arc::new(Mutex::new(tracker.wants(0)));
    let ctx = Box::into_raw(Box::new(Ctx { out: out.clone(), tracker, facts: rx, want: want.clone(), unowned: unowned.clone(), schema: HashMap::new() }));
    let mut lf: EVENT_TRACE_LOGFILEW = unsafe { std::mem::zeroed() };
    lf.LoggerName = wname.as_ptr() as *mut u16;
    lf.Anonymous1.ProcessTraceMode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD;
    lf.Anonymous2.EventRecordCallback = Some(on_event);
    lf.Context = ctx as *mut c_void;
    let th: PROCESSTRACE_HANDLE = unsafe { OpenTraceW(&mut lf) };
    if th.Value == u64::MAX {
        let e = unsafe { GetLastError() };
        drop(unsafe { Box::from_raw(ctx) });
        return Err(StartOutcome::CreatedThenFailed(if e == 0 { UNKNOWN_ERROR } else { e }));
    }
    let ctx_addr = ctx as usize;
    std::thread::spawn(move || unsafe {
        ProcessTrace(&th, 1, std::ptr::null(), std::ptr::null());
        CloseTrace(th);
        drop(Box::from_raw(ctx_addr as *mut Ctx));
    });
    let stop = Arc::new(AtomicBool::new(false));
    // 세션을 켠 뒤에 처음 목록을 찍는다(D-U2)
    let (rs, rtx) = (stop.clone(), tx.clone());
    std::thread::spawn(move || resolver(want, rtx, rs));
    let (st, nm, o) = (stop.clone(), name.to_string(), out.clone());
    std::thread::spawn(move || {
        let mut last = (0u64, 0u64);
        loop {
            std::thread::sleep(STATUS_EVERY);
            if st.load(Ordering::SeqCst) {
                break;
            }
            let Some(q) = control(&nm, EVENT_TRACE_CONTROL_QUERY) else { continue };
            let now = (q.p.EventsLost as u64 + q.p.RealTimeBuffersLost as u64, unowned.load(Ordering::Relaxed));
            // 놓친 수가 늘면 계정 기억을 버리게(D-U3·U5)
            if now.0 > last.0 && tx.send(Facts::Lost).is_err() {
                break;
            }
            if now != last {
                last = now;
                if !o.publish(&status_line(now.0, now.1)) {
                    break;
                }
            }
        }
    });
    Ok(Running { name: name.to_string(), stop })
}

impl Source for EtwSource {
    fn start(&mut self, out: Publisher) {
        // 기록이 남은 이름을 먼저 정리하고, 새 이름을 적은 뒤에 세션을 만든다(R11·R15). 남의 세션은 건드리지 않음
        let name = trace_name(self.debug, std::process::id(), nonce());
        let mut made = None;
        let mut rec = self.record.lock().unwrap_or_else(|e| e.into_inner());
        let res = rec.start(&mut EtwTracer, &name, &mut || match open(&name, &out) {
            Ok(r) => {
                made = Some(r);
                StartOutcome::Started
            }
            Err(o) => o,
        });
        drop(rec);
        match res {
            Ok(()) => self.cur = made,
            Err(code) => {
                out.publish(&start_failed_line(code));
            }
        }
    }

    fn stop(&mut self) {
        if let Some(r) = self.cur.take() {
            r.stop.store(true, Ordering::SeqCst);
            self.record.lock().unwrap_or_else(|e| e.into_inner()).end(&mut EtwTracer, &r.name);
        }
    }
}
