//! [NET-3h] 계정 출처 Windows 조회(docs/ai/net3d-cases.md — NET-3d E806~E813: LOCAL SERVICE도 모두 얻음).
//! 프로세스를 열지 않는다. 결과는 판정 층(`owner::Tracker`)이 판정한다. **ETW 콜백에서 부르지 않는다**(D-U13 — etw.rs `resolver` 스레드만).
//! 시각은 ETW 머리와 같은 1601년부터 100ns 시스템 시각.
use crate::core::owner::{session_sid, ProcFact, ServiceFact, SessionFact};
use std::ffi::c_void;
use std::time::{SystemTime, UNIX_EPOCH};
use windows_sys::Wdk::System::SystemInformation::{NtQuerySystemInformation, SystemProcessInformation};
use windows_sys::Win32::Foundation::{LocalFree, ERROR_MORE_DATA};
use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows_sys::Win32::Security::LookupAccountNameW;
use windows_sys::Win32::System::RemoteDesktop::{
    WTSDomainName, WTSEnumerateSessionsW, WTSFreeMemory, WTSQuerySessionInformationW, WTSSessionInfo, WTSUserName, WTSINFOW, WTS_SESSION_INFOW,
};
use windows_sys::Win32::System::Services::{
    CloseServiceHandle, EnumServicesStatusExW, OpenSCManagerW, OpenServiceW, QueryServiceConfigW, ENUM_SERVICE_STATUS_PROCESSW, QUERY_SERVICE_CONFIGW,
    SC_ENUM_PROCESS_INFO, SC_MANAGER_CONNECT, SC_MANAGER_ENUMERATE_SERVICE, SERVICE_ACTIVE, SERVICE_QUERY_CONFIG, SERVICE_WIN32,
};

/// 1601년부터 100ns(ETW 머리 시각과 같은 꼴)
pub fn now() -> i64 {
    let d = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    (d.as_nanos() / 100) as i64 + 116_444_736_000_000_000
}

/// 프로세스 목록 버퍼 상한(U22)
const SNAPSHOT_MAX: usize = 64 << 20;
const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004u32 as i32;

/// 프로세스 목록(NtQuerySystemInformation — 프로세스를 열지 않음). 오류면 NTSTATUS(또는 1 = 상한 넘음·64비트 아님)
pub fn proc_snapshot() -> Result<Vec<ProcFact>, u32> {
    with_snapshot(|b, _| parse_procs(b))
}

/// [NET-8] 프로세스 목록 + 실행 파일 이름(경로 없음 — D-P2 (가)). 이름은 `parse_procs_named` 규칙
pub fn proc_snapshot_named() -> Result<Vec<(ProcFact, Option<String>)>, u32> {
    with_snapshot(parse_procs_named)
}

// 목록 바이트를 받아 f(바이트, 버퍼 시작 주소)에 넘김
fn with_snapshot<T>(f: impl Fn(&[u8], u64) -> T) -> Result<T, u32> {
    if std::mem::size_of::<usize>() != 8 {
        return Err(1);
    }
    let mut size: usize = 1 << 20;
    for _ in 0..8 {
        let mut buf: Vec<u64> = vec![0; size / 8];
        let mut need = 0u32;
        let st = unsafe { NtQuerySystemInformation(SystemProcessInformation, buf.as_mut_ptr() as *mut c_void, (buf.len() * 8) as u32, &mut need) };
        if st == STATUS_INFO_LENGTH_MISMATCH {
            size = (need as usize).max(size * 2).saturating_add(1 << 16).next_multiple_of(8);
            if size > SNAPSHOT_MAX {
                return Err(1);
            }
            continue;
        }
        if st < 0 {
            return Err(st as u32);
        }
        let bytes = unsafe { std::slice::from_raw_parts(buf.as_ptr() as *const u8, buf.len() * 8) };
        return Ok(f(bytes, buf.as_ptr() as u64));
    }
    Err(1)
}

/// [NET-8] 목록 이름 상한(UTF-16 글자가 아니라 char 수 — 넘으면 "…" + 끝 259자, 앱 cap_path와 같은 꼴 — D-Y1)
pub const PROC_NAME_MAX: usize = 260;

/// [NET-8] 목록 바이트 → (칸, 이름). `base` = 버퍼 시작 주소: 이름 Buffer는 버퍼 안을 가리키는 절대 주소라
/// 주소를 따라가지 않고 `base`를 빼 바이트 조각 자리로만 읽는다(P15). 이름은 **그 칸 안**에 있을 때만(P14 — 버퍼 밖·앞·넘침·다른 칸 0),
/// Length가 0·홀수·Max보다 크거나 포인터 0이면 이름 없음. 이름이 틀려도 PID·세션·생성 시각은 그대로 둔다(계정 판정 회귀 0).
pub fn parse_procs_named(b: &[u8], base: u64) -> Vec<(ProcFact, Option<String>)> {
    let rd16 = |o: usize| b.get(o..o.checked_add(2)?).map(|x| u16::from_le_bytes([x[0], x[1]]));
    let rd32 = |o: usize| b.get(o..o.checked_add(4)?).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]]));
    let rd64 = |o: usize| b.get(o..o.checked_add(8)?).map(|x| i64::from_le_bytes([x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7]]));
    let mut out = Vec::new();
    let mut off = 0usize;
    while let (Some(next), Some(create), Some(pid), Some(session)) = (rd32(off), rd64(off + 32), rd64(off + 80), rd32(off + 100)) {
        let end = if next == 0 { b.len() } else { off.saturating_add(next as usize).min(b.len()) };
        let name = match (rd16(off + 56), rd16(off + 58), rd64(off + 64)) {
            (Some(len), Some(max), Some(ptr)) => name_at(b, base, off, end, len, max, ptr as u64),
            _ => None,
        };
        out.push((ProcFact { pid: pid as u32, session, create }, name));
        if next == 0 {
            break;
        }
        match off.checked_add(next as usize) {
            Some(n) if n < b.len() => off = n,
            _ => break,
        }
    }
    out
}

// 칸 [off, end) 안의 UNICODE_STRING 이름(바이트 조각만)
fn name_at(b: &[u8], base: u64, off: usize, end: usize, len: u16, max: u16, ptr: u64) -> Option<String> {
    if len == 0 || len % 2 != 0 || len > max || ptr == 0 {
        return None;
    }
    let rel = usize::try_from(ptr.checked_sub(base)?).ok()?;
    let stop = rel.checked_add(len as usize)?;
    if rel < off || stop > end {
        return None;
    }
    let units: Vec<u16> = b.get(rel..stop)?.chunks_exact(2).map(|x| u16::from_le_bytes([x[0], x[1]])).collect();
    proc_name_text(&units)
}

/// [NET-8] 이름 글자 규칙(D-Y1): 첫 NUL에서 자름(ETW 글자 해석과 같음), 짝 없는 서로게이트 → U+FFFD(D-P4 (가)),
/// PROC_NAME_MAX를 넘으면 "…" + 끝 259자, 빈 이름은 없음
pub fn proc_name_text(units: &[u16]) -> Option<String> {
    let cut = units.iter().position(|&u| u == 0).unwrap_or(units.len());
    let s = String::from_utf16_lossy(&units[..cut]);
    let n = s.chars().count();
    if n == 0 {
        return None;
    }
    if n > PROC_NAME_MAX {
        let tail: String = s.chars().skip(n - (PROC_NAME_MAX - 1)).collect();
        return Some(format!("…{tail}"));
    }
    Some(s)
}

// SYSTEM_PROCESS_INFORMATION(64비트): 다음 칸 +0, 생성 시각 +32, PID +80, 세션 +100
fn parse_procs(b: &[u8]) -> Vec<ProcFact> {
    let rd32 = |o: usize| b.get(o..o + 4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]]));
    let rd64 = |o: usize| b.get(o..o + 8).map(|x| i64::from_le_bytes([x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7]]));
    let mut out = Vec::new();
    let mut off = 0usize;
    while let (Some(next), Some(create), Some(pid), Some(session)) = (rd32(off), rd64(off + 32), rd64(off + 80), rd32(off + 100)) {
        out.push(ProcFact { pid: pid as u32, session, create });
        if next == 0 {
            break;
        }
        match off.checked_add(next as usize) {
            Some(n) if n < b.len() => off = n,
            _ => break,
        }
    }
    out
}

fn from_wide(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let mut n = 0;
    unsafe {
        while *p.add(n) != 0 && n < 4096 {
            n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn session_text(id: u32, class: i32) -> Option<String> {
    let mut p: *mut u16 = std::ptr::null_mut();
    let mut n = 0u32;
    if unsafe { WTSQuerySessionInformationW(std::ptr::null_mut(), id, class, &mut p, &mut n) } == 0 {
        return None;
    }
    let s = from_wide(p);
    unsafe { WTSFreeMemory(p as *mut c_void) };
    Some(s)
}

fn session_logon(id: u32) -> Option<i64> {
    let mut p: *mut u16 = std::ptr::null_mut();
    let mut n = 0u32;
    if unsafe { WTSQuerySessionInformationW(std::ptr::null_mut(), id, WTSSessionInfo, &mut p, &mut n) } == 0 {
        return None;
    }
    let ok = !p.is_null() && n as usize >= std::mem::size_of::<WTSINFOW>();
    let t = ok.then(|| unsafe { std::ptr::read_unaligned(p as *const WTSINFOW) }.LogonTime);
    unsafe { WTSFreeMemory(p as *mut c_void) };
    t
}

// `도메인\이름` → (SID 글자, 종류). LookupAccountNameW(도메인 PC면 DC에 물음 — D-U6)
fn lookup(query: &str) -> Option<(String, u32)> {
    let name = wide(query);
    let mut sid = [0u8; 256];
    let mut cb = sid.len() as u32;
    let mut dom = [0u16; 256];
    let mut cd = dom.len() as u32;
    let mut use_ = 0i32;
    if unsafe { LookupAccountNameW(std::ptr::null(), name.as_ptr(), sid.as_mut_ptr() as *mut c_void, &mut cb, dom.as_mut_ptr(), &mut cd, &mut use_) } == 0 {
        return None;
    }
    let mut s: *mut u16 = std::ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(sid.as_mut_ptr() as *mut c_void, &mut s) } == 0 {
        return None;
    }
    let text = from_wide(s);
    unsafe { LocalFree(s as *mut c_void) };
    Some((text, use_ as u32))
}

/// 세션 표: 세션마다 로그온 시각과 사용자 SID(사용자 없음·조회 실패·이름이 바뀌는 틈이면 None — 판정 층이 모름으로)
pub fn session_table() -> Vec<SessionFact> {
    let mut info: *mut WTS_SESSION_INFOW = std::ptr::null_mut();
    let mut n = 0u32;
    if unsafe { WTSEnumerateSessionsW(std::ptr::null_mut(), 0, 1, &mut info, &mut n) } == 0 || info.is_null() {
        return Vec::new();
    }
    let ids: Vec<u32> = (0..n.min(4096) as usize).map(|i| unsafe { (*info.add(i)).SessionId }).collect();
    unsafe { WTSFreeMemory(info as *mut c_void) };
    let mut out = Vec::new();
    for id in ids {
        let Some(logon) = session_logon(id) else {
            out.push(SessionFact { id, logon: i64::MAX, sid: None });
            continue;
        };
        let user = session_text(id, WTSUserName);
        let domain = session_text(id, WTSDomainName);
        // 이름을 읽는 사이 로그오프·새 로그온이 있었으면 버림(U10)
        let same = session_logon(id) == Some(logon);
        let sid = match (user, domain) {
            // 도메인과 결과 꼴을 묶음(NET-10 D-E1 (다) — AzureAD ↔ S-1-12-)
            (Some(u), Some(d)) if same => session_sid(&d, &u, lookup),
            _ => None,
        };
        out.push(SessionFact { id, logon, sid });
    }
    out
}

/// 실행 중 Win32 서비스: PID·이름·종류·시작 계정(설정을 못 읽으면 None)
pub fn service_table() -> Vec<ServiceFact> {
    let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT | SC_MANAGER_ENUMERATE_SERVICE) };
    if scm.is_null() {
        return Vec::new();
    }
    const CB: usize = 256 * 1024;
    let mut buf: Vec<u64> = vec![0; CB / 8];
    let mut cfg: Vec<u64> = vec![0; 8192 / 8];
    let mut out = Vec::new();
    let mut resume = 0u32;
    for _ in 0..64 {
        let mut need = 0u32;
        let mut n = 0u32;
        let ok = unsafe { EnumServicesStatusExW(scm, SC_ENUM_PROCESS_INFO, SERVICE_WIN32, SERVICE_ACTIVE, buf.as_mut_ptr() as *mut u8, CB as u32, &mut need, &mut n, &mut resume, std::ptr::null()) } != 0;
        let more = !ok && unsafe { windows_sys::Win32::Foundation::GetLastError() } == ERROR_MORE_DATA;
        if !ok && !more {
            break;
        }
        let list = buf.as_ptr() as *const ENUM_SERVICE_STATUS_PROCESSW;
        for i in 0..(n as usize).min(CB / std::mem::size_of::<ENUM_SERVICE_STATUS_PROCESSW>()) {
            let e = unsafe { &*list.add(i) };
            let pid = e.ServiceStatusProcess.dwProcessId;
            if pid == 0 {
                continue;
            }
            let name = from_wide(e.lpServiceName);
            let kind = e.ServiceStatusProcess.dwServiceType;
            let start = unsafe {
                let w = wide(&name);
                let sv = OpenServiceW(scm, w.as_ptr(), SERVICE_QUERY_CONFIG);
                if sv.is_null() {
                    None
                } else {
                    let mut nd = 0u32;
                    let c = cfg.as_mut_ptr() as *mut QUERY_SERVICE_CONFIGW;
                    let r = if QueryServiceConfigW(sv, c, (cfg.len() * 8) as u32, &mut nd) != 0 { Some(from_wide((*c).lpServiceStartName)) } else { None };
                    CloseServiceHandle(sv);
                    r
                }
            };
            out.push(ServiceFact { pid, name, kind, start });
        }
        if !more {
            break;
        }
    }
    unsafe { CloseServiceHandle(scm) };
    out
}
