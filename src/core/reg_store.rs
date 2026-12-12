//! [NET-3e] 레지스트리 기록 저장소(Windows) — 사례 docs/ai/net3e-cases.md R3·R5·R6(K6)·R8·R9·R12.
//! - 키를 **열기만** 한다(`RegOpenKeyExW`) — 만들지 않는다(R3: 수집기가 만든 키는 주인이 LOCAL SERVICE라 이웃이 다시 쓸 수 있음).
//! - 읽기는 `RegQueryValueExW` 한 번, 상한 크기 버퍼로: 크기를 먼저 묻지 않아 경쟁이 없고(K11), 넘으면 234 → `TooBig`(본문 안 읽음 — R8).
//!   펼치는 판독기(`RegGetValueW`)를 쓰지 않는다(K6). 형은 그대로 돌려주고 해석에서 거른다.
//! - 쓰기는 `RegSetValueExW`(REG_MULTI_SZ) 하나. Flush 없음(D-R2). 실패하면 다른 장소로 물러나지 않는다(R5).
//! - [NET-3f] 확인(`check`): 서비스 키(Parameters의 부모)·Security·Parameters의 주인·DACL 글자(`RegGetKeySecurity`)와
//!   이 프로세스가 받는 권한(그 핸들에서 비트마다 다시 열어 봄 — 열리면 바로 닫고 쓰지 않음)을 `key_acl`로 판정한다(D-F1 (다)).
//!   흉내 낸 스레드에서는 판정하지 않는다(F18). Parameters는 판정한 그 핸들을 붙잡아 다음 읽기·쓰기에 쓴다(F17 — 이름 바꾸기·다시 만들기로 다른 키가 끼지 않음).
//! - [NET-5f] SCM 서비스 SD 판정 뒤 길(`check_after_scm` — `SvcChecked`만 부름)은 Security 경로를 쓰기 계열 비트마다
//!   따라감·OPEN_LINK로 열어 보고(열리면 바로 닫음) `judge_keys_after_scm`으로 판정한다 — SCM이 만든 Security는 서비스가 못 읽으므로(K-D1).
//!   키 판정만 부르는 길(`Store::check`)은 그대로 `judge_keys`.
use crate::core::key_acl::{judge_keys, judge_keys_after_scm, Probe, SecurityTest, WRITE_BITS};
use crate::core::trace_record::{Store, Value, CODE_KEY_UNVERIFIED, MAX_BYTES, REG_MULTI_SZ, SERVICE_PARAMETERS, VALUE_NAME};
use std::ffi::c_void;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HANDLE};
use windows_sys::Win32::Security::Authorization::{ConvertSecurityDescriptorToStringSecurityDescriptorW, SDDL_REVISION_1};
use windows_sys::Win32::Security::{DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, TOKEN_QUERY};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegGetKeySecurity, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_SET_VALUE,
    REG_OPTION_OPEN_LINK,
};
use windows_sys::Win32::System::Threading::{GetCurrentThread, OpenThreadToken};

const ERROR_FILE_NOT_FOUND: u32 = 2;
const ERROR_INSUFFICIENT_BUFFER: u32 = 122;
const ERROR_MORE_DATA: u32 = 234;
const ERROR_NO_TOKEN: u32 = 1008;
const READ_CONTROL: u32 = 0x0002_0000;
/// 받은 권한을 볼 비트: 읽기 계열과 쓰기 계열(값 쓰기·하위 키·링크·DELETE·WRITE_DAC·WRITE_OWNER) 하나씩
const PROBE_BITS: [u32; 10] = [0x1, 0x2, 0x4, 0x8, 0x10, 0x20, 0x1_0000, READ_CONTROL, 0x4_0000, 0x8_0000];
/// 보안 설명자 크기 다시 묻기 상한(F22 — 끝없이 다시 묻지 않음)
const SD_TRIES: usize = 3;
/// 보안 설명자 버퍼 상한
const MAX_SD: u32 = 64 * 1024;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

/// 열린 키(핸들은 정수로 — 저장소가 스레드를 건너가므로)
struct Key(usize);
impl Key {
    fn h(&self) -> HKEY {
        self.0 as HKEY
    }
}
impl Drop for Key {
    fn drop(&mut self) {
        unsafe { RegCloseKey(self.h()) };
    }
}

fn open(root: HKEY, path: &[u16], access: u32) -> Result<Key, u32> {
    open_opt(root, path, 0, access)
}

/// [NET-5f] SCM 뒤 판정 함수 꼴(서비스 키, Security, Security 자기 시험, Parameters)
type AfterScmJudge = dyn Fn(&Probe, &Probe, &SecurityTest, &Probe) -> Result<(), u32>;

pub struct RegStore {
    root: usize,
    path: String,
    /// [NET-3f] 판정한 Parameters 핸들 — 있으면 읽기·쓰기는 이것으로
    held: Option<Key>,
}

impl RegStore {
    /// 서비스 기록 자리(HKLM — 설치기가 만든 Parameters 키)
    pub fn service() -> RegStore {
        RegStore::at(HKEY_LOCAL_MACHINE, SERVICE_PARAMETERS)
    }

    /// 다른 키(시험 — HKCU 시험 키). 서비스 키 자리는 `path`의 부모
    pub fn at(root: HKEY, path: &str) -> RegStore {
        RegStore { root: root as usize, path: path.to_string(), held: None }
    }

    /// [NET-3f] 키 셋을 보고 `judge`로 판정한다. 허용이면 판정한 Parameters 핸들을 붙잡는다. 흉내 중이면 판정하지 않는다(F18)
    pub fn check_with(&mut self, judge: &dyn Fn(&Probe, &Probe, &Probe) -> Result<(), u32>) -> Result<(), u32> {
        self.held = None;
        if impersonating() {
            return Err(CODE_KEY_UNVERIFIED);
        }
        let root = self.root as HKEY;
        let (service, security) = match self.path.rsplit_once('\\') {
            Some((parent, _)) => (probe_key(root, parent), probe_key(root, &format!(r"{parent}\Security"))),
            None => (Probe::Missing, Probe::Missing),
        };
        let (parameters, key) = self.open_parameters();
        judge(&service, &security, &parameters)?;
        self.held = key;
        Ok(())
    }

    /// [NET-5f] SCM SD 판정이 같은 확인 안에서 먼저 통과한 뒤의 확인(`Store::check_after_service_sd` — `SvcChecked`만 부름).
    /// 키 셋에 더해 Security 경로 자기 시험을 하고 `judge_keys_after_scm`으로 판정한다(D-T1 (다))
    pub fn check_after_scm(&mut self) -> Result<(), u32> {
        self.check_after_scm_with(&judge_keys_after_scm)
    }

    /// [NET-5f] `check_after_scm`의 판정 함수를 받는 꼴(시험). 흉내 중이면 판정하지 않는다(F18·T9)
    pub fn check_after_scm_with(&mut self, judge: &AfterScmJudge) -> Result<(), u32> {
        self.held = None;
        if impersonating() {
            return Err(CODE_KEY_UNVERIFIED);
        }
        let root = self.root as HKEY;
        let (service, (security, test)) = match self.path.rsplit_once('\\') {
            Some((parent, _)) => (probe_key(root, parent), probe_security(root, &format!(r"{parent}\Security"))),
            None => (Probe::Missing, (Probe::Missing, SecurityTest::default())),
        };
        let (parameters, key) = self.open_parameters();
        judge(&service, &security, &test, &parameters)?;
        self.held = key;
        Ok(())
    }

    // 값 읽기·쓰기까지 연 한 핸들(쓰기가 거부되면 읽기만 — 쓰기는 나중에 "기록 못 씀"으로 실패)과 그 판정 재료
    fn open_parameters(&self) -> (Probe, Option<Key>) {
        let root = self.root as HKEY;
        let w = wide(&self.path);
        let opened = match open(root, &w, KEY_QUERY_VALUE | KEY_SET_VALUE | READ_CONTROL) {
            Err(5) => open(root, &w, KEY_QUERY_VALUE | READ_CONTROL),
            r => r,
        };
        match opened {
            Ok(k) => (see(&k), Some(k)),
            Err(ERROR_FILE_NOT_FOUND) => (Probe::Missing, None),
            Err(e) => (Probe::Unreadable(e), None),
        }
    }

    fn handle(&self, access: u32) -> Result<HeldOrOwned<'_>, u32> {
        match &self.held {
            Some(k) => Ok(HeldOrOwned::Held(k)),
            None => open(self.root as HKEY, &wide(&self.path), access).map(HeldOrOwned::Owned),
        }
    }
}

enum HeldOrOwned<'a> {
    Held(&'a Key),
    Owned(Key),
}
impl HeldOrOwned<'_> {
    fn h(&self) -> HKEY {
        match self {
            HeldOrOwned::Held(k) => k.h(),
            HeldOrOwned::Owned(k) => k.h(),
        }
    }
}

// 이 스레드가 남을 흉내 내는 중인가(스레드 토큰이 있음). 모르면 흉내 중으로 본다. [NET-5b] svc_query_win도 씀
pub(crate) fn impersonating() -> bool {
    let mut t: HANDLE = std::ptr::null_mut();
    if unsafe { OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, 1, &mut t) } != 0 {
        unsafe { CloseHandle(t) };
        return true;
    }
    let e = unsafe { GetLastError() };
    e != ERROR_NO_TOKEN
}

/// [NET-3f] 키 하나를 본다: READ_CONTROL로 열어 주인·DACL 글자와 받은 권한. 없음 2 → Missing, 그 밖 실패 → Unreadable
pub fn probe_key(root: HKEY, path: &str) -> Probe {
    match open(root, &wide(path), READ_CONTROL) {
        Ok(k) => see(&k),
        Err(ERROR_FILE_NOT_FOUND) => Probe::Missing,
        Err(e) => Probe::Unreadable(e),
    }
}

/// [NET-5f] Security 경로 자기 시험(D-T1 (다) ②·D-T7): 쓰기 계열 비트마다 링크를 따라가는 열기와 `REG_OPTION_OPEN_LINK` 열기를
/// 해 본다 — 열리면 **바로 닫고 아무 호출에도 쓰지 않는다**(T10). 링크는 OPEN_LINK + 값 읽기로 열려 `SymbolicLinkValue`가 보일 때만 참
/// (못 읽는 키는 링크인지 알 수 없다 — 그때는 거짓, 쓰기 비트 시험이 OPEN_LINK 쪽도 봄).
pub fn security_test(root: HKEY, path: &str) -> SecurityTest {
    let w = wide(path);
    let mut opened = 0;
    for bit in WRITE_BITS {
        for opt in [0, REG_OPTION_OPEN_LINK] {
            if open_opt(root, &w, opt, bit).is_ok() {
                opened |= bit;
            }
        }
    }
    let link = match open_opt(root, &w, REG_OPTION_OPEN_LINK, KEY_QUERY_VALUE) {
        Ok(k) => {
            let name = wide("SymbolicLinkValue");
            let mut ty = 0u32;
            let mut len = 0u32;
            let r = unsafe { RegQueryValueExW(k.h(), name.as_ptr(), std::ptr::null(), &mut ty, std::ptr::null_mut(), &mut len) };
            r == 0 || r == ERROR_MORE_DATA
        }
        Err(_) => false,
    };
    SecurityTest { opened, link }
}

/// [NET-5f] Security 키를 본 결과(`probe_key` — 링크를 따라감)와 자기 시험
pub fn probe_security(root: HKEY, path: &str) -> (Probe, SecurityTest) {
    (probe_key(root, path), security_test(root, path))
}

fn open_opt(root: HKEY, path: &[u16], opt: u32, access: u32) -> Result<Key, u32> {
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe { RegOpenKeyExW(root, path.as_ptr(), opt, access, &mut h) };
    if r != 0 {
        return Err(r);
    }
    Ok(Key(h as usize))
}

// 열린 키의 보안 설명자 글자와, 같은 키를 비트마다 다시 열어 본 받은 권한
fn see(k: &Key) -> Probe {
    let sddl = match key_sddl(k) {
        Ok(s) => s,
        Err(e) => return Probe::Unreadable(e),
    };
    let empty = [0u16];
    let mut granted = 0;
    for bit in PROBE_BITS {
        if let Ok(again) = open(k.h(), &empty, bit) {
            drop(again);
            granted |= bit;
        }
    }
    Probe::Seen { sddl, granted }
}

fn key_sddl(k: &Key) -> Result<String, u32> {
    let info = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
    let mut buf: Vec<u64> = Vec::new();
    for _ in 0..SD_TRIES {
        let mut n = (buf.len() * 8) as u32;
        let p = if buf.is_empty() { std::ptr::null_mut() } else { buf.as_mut_ptr() as *mut c_void };
        match unsafe { RegGetKeySecurity(k.h(), info, p, &mut n) } {
            0 if !buf.is_empty() => return sd_text(p, info),
            0 | ERROR_INSUFFICIENT_BUFFER if n > 0 && n <= MAX_SD => buf = vec![0u64; (n as usize).div_ceil(8)],
            ERROR_INSUFFICIENT_BUFFER => return Err(ERROR_INSUFFICIENT_BUFFER),
            e => return Err(e),
        }
    }
    Err(ERROR_INSUFFICIENT_BUFFER)
}

/// 보안 설명자 → 글자(주인·DACL 등 `info`). [NET-5b] svc_query_win도 씀
pub(crate) fn sd_text(sd: *mut c_void, info: u32) -> Result<String, u32> {
    let mut p: *mut u16 = std::ptr::null_mut();
    let mut len = 0u32;
    if unsafe { ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, info, &mut p, &mut len) } == 0 || p.is_null() {
        return Err(unsafe { GetLastError() });
    }
    let mut n = 0;
    while n < (len as usize).max(1) && unsafe { *p.add(n) } != 0 {
        n += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, n) });
    unsafe { LocalFree(p as *mut c_void) };
    Ok(s)
}

impl Store for RegStore {
    fn read(&mut self) -> Result<Value, u32> {
        let k = self.handle(KEY_QUERY_VALUE)?;
        let name = wide(VALUE_NAME);
        let mut buf = vec![0u8; MAX_BYTES];
        let mut len = MAX_BYTES as u32;
        let mut ty = 0u32;
        let r = unsafe { RegQueryValueExW(k.h(), name.as_ptr(), std::ptr::null(), &mut ty, buf.as_mut_ptr(), &mut len) };
        match r {
            0 => {
                buf.truncate((len as usize).min(MAX_BYTES));
                Ok(Value::Data(ty, buf))
            }
            ERROR_FILE_NOT_FOUND => Ok(Value::Missing),
            ERROR_MORE_DATA => Ok(Value::TooBig),
            e => Err(e),
        }
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), u32> {
        let k = self.handle(KEY_SET_VALUE)?;
        let name = wide(VALUE_NAME);
        let r = unsafe { RegSetValueExW(k.h(), name.as_ptr(), 0, REG_MULTI_SZ, bytes.as_ptr(), bytes.len() as u32) };
        if r == 0 {
            Ok(())
        } else {
            Err(r)
        }
    }

    fn check(&mut self) -> Result<(), u32> {
        self.check_with(&judge_keys)
    }
    fn check_after_service_sd(&mut self) -> Result<(), u32> {
        self.check_after_scm()
    }
}
