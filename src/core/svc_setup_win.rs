//! [NET-5c] 등록 도우미의 Windows 쪽(SCM·Parameters 키·WER 값·프로세스·최종 경로) — 사례 docs/ai/net5-cases.md I7·I12·I13·I16·I25.
//! - 경로는 환경 변수·HKCU에서 정하지 않는다(I16): 기본 폴더는 HKLM 64비트 `ProgramFilesDir`(D-I15), 자기 위치는 실행 파일 핸들의 최종 경로.
//! - Parameters 키는 링크를 따라가지 않고(`REG_OPTION_OPEN_LINK`) 보고, 만들 때 보안 설명자를 함께 준다(I12 — 상속 ACL이 붙은 순간 없음).
//!   이미 있으면 만들기는 실패한다(조용히 열지 않음). 링크·하위 키가 있으면 차례(`svc_install`)가 거부한다(재귀 삭제 없음).
//! - [NET-5i] `Security` 키는 읽기만(`security_key` — 링크·없음·글자·오류를 나눔), 판정은 `svc_install::judge_security`.
//! - 강제 종료는 `pid_exe`로 확인한 그 PID를 **같은 핸들에서 다시 확인**한 뒤에만(I25 — PID 재사용 H9).
use crate::core::etw;
use crate::core::service::SERVICE_NAME;
use crate::core::svc_install::{reconfigure_group, security_path, Config, ParamsState, SecurityKey, SetupOs, Status};
use crate::core::svc_plan::{ACCOUNT, ERROR_CONTROL, SERVICE_TYPE, START_TYPE, WER_KEY, WER_VALUE};
use crate::core::trace_record::SERVICE_PARAMETERS;
use std::ffi::c_void;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HANDLE, INVALID_HANDLE_VALUE, LUID};
use windows_sys::Win32::Security::Authorization::{
    ConvertSecurityDescriptorToStringSecurityDescriptorW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows_sys::Win32::Security::{
    AdjustTokenPrivileges, GetSecurityDescriptorDacl, GetSecurityDescriptorGroup, GetSecurityDescriptorOwner, LookupPrivilegeValueW, ACL,
    DACL_SECURITY_INFORMATION, GROUP_SECURITY_INFORMATION, LUID_AND_ATTRIBUTES, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
    PSID, SECURITY_ATTRIBUTES, SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, GetFinalPathNameByHandleW, FILE_FLAG_BACKUP_SEMANTICS, FILE_NAME_NORMALIZED, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    OPEN_EXISTING, VOLUME_NAME_DOS,
};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegEnumValueW, RegGetKeySecurity, RegOpenKeyExW, RegQueryInfoKeyW, RegQueryValueExW, RegSetKeySecurity, RegSetValueExW, HKEY,
    HKEY_LOCAL_MACHINE, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, KEY_SET_VALUE, KEY_WOW64_64KEY, REG_CREATED_NEW_KEY, REG_DWORD, REG_LINK, REG_OPTION_OPEN_LINK,
};
use windows_sys::Win32::System::Services::{
    ChangeServiceConfig2W, ChangeServiceConfigW, CloseServiceHandle, ControlService, CreateServiceW, DeleteService, OpenSCManagerW, OpenServiceW, QueryServiceConfig2W,
    QueryServiceConfigW, QueryServiceObjectSecurity, QueryServiceStatusEx, SetServiceObjectSecurity, StartServiceW, QUERY_SERVICE_CONFIGW, SC_ACTION, SC_ACTION_RESTART,
    SC_HANDLE, SC_MANAGER_CONNECT, SC_MANAGER_CREATE_SERVICE, SC_STATUS_PROCESS_INFO, SERVICE_ALL_ACCESS, SERVICE_CONFIG_FAILURE_ACTIONS,
    SERVICE_CONFIG_FAILURE_ACTIONS_FLAG, SERVICE_CONFIG_REQUIRED_PRIVILEGES_INFO, SERVICE_CONFIG_SERVICE_SID_INFO, SERVICE_CONTROL_STOP, SERVICE_FAILURE_ACTIONSW,
    SERVICE_FAILURE_ACTIONS_FLAG, SERVICE_REQUIRED_PRIVILEGES_INFOW, SERVICE_SID_INFO, SERVICE_STATUS, SERVICE_STATUS_PROCESS,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_TERMINATE,
};

const ERROR_FILE_NOT_FOUND: u32 = 2;
const ERROR_ACCESS_DENIED: u32 = 5;
const ERROR_INVALID_DATA: u32 = 13;
const ERROR_INSUFFICIENT_BUFFER: u32 = 122;
const ERROR_ALREADY_EXISTS: u32 = 183;
const ERROR_MORE_DATA: u32 = 234;
const ERROR_SERVICE_DOES_NOT_EXIST: u32 = 1060;
const REG_SZ: u32 = 1;
const READ_CONTROL: u32 = 0x0002_0000;
const WRITE_DAC: u32 = 0x0004_0000;
const WRITE_OWNER: u32 = 0x0008_0000;
/// 값 개수·값 크기·버퍼 상한(믿지 않는 키를 끝없이 읽지 않음)
const MAX_VALUES: u32 = 1024;
const MAX_VALUE_BYTES: u32 = 1 << 20;
const MAX_BUF: u32 = 1 << 20;
const PROGRAM_FILES_KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion";
const PROGRAM_FILES_VALUE: &str = "ProgramFilesDir";
const DISPLAY_NAME: &str = "sumun collector";

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

/// 이중 널 끝 글자 목록
fn multi_wide(items: &[&str]) -> Vec<u16> {
    let mut v: Vec<u16> = Vec::new();
    for s in items {
        v.extend(s.encode_utf16());
        v.push(0);
    }
    v.push(0);
    if items.is_empty() {
        v.push(0);
    }
    v
}

fn last_error() -> u32 {
    unsafe { GetLastError() }
}

/// 널 끝 넓은 글자 포인터 → String(널이면 빈 글자)
unsafe fn from_pwstr(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let mut n = 0;
    while *p.add(n) != 0 {
        n += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
}

/// 이중 널 끝 목록 포인터 → 글자들
unsafe fn from_multi(p: *const u16) -> Vec<String> {
    let mut out = Vec::new();
    if p.is_null() {
        return out;
    }
    let mut q = p;
    loop {
        let s = from_pwstr(q);
        if s.is_empty() {
            break;
        }
        q = q.add(s.encode_utf16().count() + 1);
        out.push(s);
    }
    out
}

/// SDDL에서 만든 보안 설명자(LocalFree)
struct Sd(PSECURITY_DESCRIPTOR);
impl Sd {
    fn parse(sddl: &str) -> Result<Sd, u32> {
        let w = wide(sddl);
        let mut raw: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(), SDDL_REVISION_1, &mut raw, std::ptr::null_mut()) } == 0 {
            return Err(last_error());
        }
        Ok(Sd(raw))
    }
}
impl Drop for Sd {
    fn drop(&mut self) {
        unsafe { LocalFree(self.0) };
    }
}

/// 보안 설명자 → SDDL(요청한 부분 중 있는 것만)
fn sd_text(sd: PSECURITY_DESCRIPTOR, info: u32) -> Result<String, u32> {
    let mut out: *mut u16 = std::ptr::null_mut();
    if unsafe { ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, info, &mut out, std::ptr::null_mut()) } == 0 {
        return Err(last_error());
    }
    let s = unsafe { from_pwstr(out) };
    unsafe { LocalFree(out as *mut c_void) };
    Ok(s)
}

const SD_PARTS: u32 = OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;

/// SDDL을 OS가 다시 쓰는 꼴로(주인·그룹·DACL 중 있는 것)
pub fn sddl_form(sddl: &str) -> Result<String, u32> {
    let sd = Sd::parse(sddl)?;
    sd_text(sd.0, SD_PARTS)
}

/// 닫히는 핸들
struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// 열린 핸들의 최종 경로(`\\?\` 앞머리 뗌 — `\\?\UNC\`는 그대로 두어 드라이브 경로 판정에서 걸림)
fn handle_final_path(h: HANDLE) -> Result<String, u32> {
    let mut buf = vec![0u16; 1024];
    loop {
        let n = unsafe { GetFinalPathNameByHandleW(h, buf.as_mut_ptr(), buf.len() as u32, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS) };
        if n == 0 {
            return Err(last_error());
        }
        if (n as usize) < buf.len() {
            let s = String::from_utf16_lossy(&buf[..n as usize]);
            return Ok(match s.strip_prefix(r"\\?\") {
                Some(rest) if !rest.starts_with(r"UNC\") => rest.to_string(),
                _ => s,
            });
        }
        if n > MAX_BUF {
            return Err(ERROR_INSUFFICIENT_BUFFER);
        }
        buf = vec![0u16; n as usize + 1];
    }
}

/// 경로의 최종 경로(재분석 지점·짧은 이름·`..`를 푼 것)
pub fn final_path(p: &str) -> Result<String, u32> {
    let w = wide(p);
    let h = unsafe {
        CreateFileW(
            w.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            std::ptr::null_mut(),
        )
    };
    if h == INVALID_HANDLE_VALUE {
        return Err(last_error());
    }
    let h = Handle(h);
    handle_final_path(h.0)
}

/// 이 실행 파일이 있는 폴더(최종 경로)
pub fn own_dir() -> Result<String, u32> {
    let exe = std::env::current_exe().map_err(|e| e.raw_os_error().unwrap_or(0) as u32)?;
    let f = final_path(&exe.to_string_lossy())?;
    match f.rsplit_once('\\') {
        Some((dir, _)) if !dir.is_empty() => Ok(dir.to_string()),
        _ => Err(ERROR_INVALID_DATA),
    }
}

/// 열린 키(닫힘)
struct Key(HKEY);
impl Drop for Key {
    fn drop(&mut self) {
        unsafe { RegCloseKey(self.0) };
    }
}

fn open_key(root: HKEY, path: &str, options: u32, access: u32) -> Result<Key, u32> {
    let w = wide(path);
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe { RegOpenKeyExW(root, w.as_ptr(), options, access | KEY_WOW64_64KEY, &mut h) };
    if r != 0 {
        return Err(r);
    }
    Ok(Key(h))
}

/// HKLM 64비트 보기 ProgramFilesDir의 최종 경로(D-I15 — 환경 변수 안 봄). REG_SZ만
pub fn program_files_dir() -> Result<String, u32> {
    let k = open_key(HKEY_LOCAL_MACHINE, PROGRAM_FILES_KEY, 0, KEY_QUERY_VALUE)?;
    let name = wide(PROGRAM_FILES_VALUE);
    let mut buf = vec![0u8; 2048];
    let mut ty = 0u32;
    let mut len = buf.len() as u32;
    let r = unsafe { RegQueryValueExW(k.0, name.as_ptr(), std::ptr::null(), &mut ty, buf.as_mut_ptr(), &mut len) };
    if r != 0 {
        return Err(r);
    }
    if ty != REG_SZ || len % 2 != 0 {
        return Err(ERROR_INVALID_DATA);
    }
    let units: Vec<u16> = buf[..len as usize].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let s = String::from_utf16(&units).map_err(|_| ERROR_INVALID_DATA)?;
    let s = s.trim_end_matches('\0');
    if s.is_empty() || s.contains('\0') {
        return Err(ERROR_INVALID_DATA);
    }
    final_path(s)
}

fn process_image(h: HANDLE) -> Result<String, u32> {
    let mut buf = vec![0u16; 32_768];
    let mut n = buf.len() as u32;
    if unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut n) } == 0 {
        return Err(last_error());
    }
    Ok(String::from_utf16_lossy(&buf[..n as usize]))
}

/// 프로세스 실행 파일 경로
pub fn pid_exe(pid: u32) -> Result<String, u32> {
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return Err(last_error());
    }
    let h = Handle(h);
    process_image(h.0)
}

/// 관리자 토큰에서 SeDebugPrivilege 켜기(수집기 프로세스 DACL에 BA가 없음 — net5-cases P13 ⓕ·I25). 실패해도 계속(끝내기가 실패로 남음)
fn enable_debug_privilege() {
    unsafe {
        let mut t: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut t) == 0 {
            return;
        }
        let t = Handle(t);
        let mut luid = LUID { LowPart: 0, HighPart: 0 };
        if LookupPrivilegeValueW(std::ptr::null(), wide("SeDebugPrivilege").as_ptr(), &mut luid) == 0 {
            return;
        }
        let tp = TOKEN_PRIVILEGES { PrivilegeCount: 1, Privileges: [LUID_AND_ATTRIBUTES { Luid: luid, Attributes: SE_PRIVILEGE_ENABLED }] };
        AdjustTokenPrivileges(t.0, 0, &tp, 0, std::ptr::null_mut(), std::ptr::null_mut());
    }
}

/// Parameters 키(뿌리 + 경로). 도우미는 HKLM `trace_record::SERVICE_PARAMETERS`, 시험은 HKCU 시험 키로 같은 코드를 쓴다
pub struct ParamsKey {
    root: usize,
    path: String,
}

impl ParamsKey {
    pub fn new(root: usize, path: &str) -> ParamsKey {
        ParamsKey { root, path: path.to_string() }
    }

    fn root(&self) -> HKEY {
        self.root as HKEY
    }

    /// 링크를 따라가지 않고 연다
    fn open(&self, access: u32) -> Result<Key, u32> {
        open_key(self.root(), &self.path, REG_OPTION_OPEN_LINK, access)
    }

    /// 있나·링크인가·하위 키 수·값 전부(이름·형·바이트)
    pub fn state(&self) -> Result<ParamsState, u32> {
        let k = match self.open(KEY_QUERY_VALUE | KEY_ENUMERATE_SUB_KEYS) {
            Ok(k) => k,
            Err(ERROR_FILE_NOT_FOUND) => return Ok(ParamsState::default()),
            Err(e) => return Err(e),
        };
        let (mut subkeys, mut nvalues, mut max_name, mut max_data) = (0u32, 0u32, 0u32, 0u32);
        let r = unsafe {
            RegQueryInfoKeyW(
                k.0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
                &mut subkeys,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut nvalues,
                &mut max_name,
                &mut max_data,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if r != 0 {
            return Err(r);
        }
        if nvalues > MAX_VALUES || max_data > MAX_VALUE_BYTES {
            return Err(ERROR_MORE_DATA);
        }
        let mut values = Vec::new();
        let mut link = false;
        for i in 0..nvalues {
            let mut name = vec![0u16; max_name as usize + 1];
            let mut name_len = name.len() as u32;
            let mut data = vec![0u8; max_data as usize];
            let mut data_len = data.len() as u32;
            let mut ty = 0u32;
            let r = unsafe { RegEnumValueW(k.0, i, name.as_mut_ptr(), &mut name_len, std::ptr::null(), &mut ty, data.as_mut_ptr(), &mut data_len) };
            if r != 0 {
                // 읽는 사이 값이 바뀜 — 믿지 않음
                return Err(r);
            }
            let n = String::from_utf16_lossy(&name[..name_len as usize]);
            if ty == REG_LINK && n.eq_ignore_ascii_case("SymbolicLinkValue") {
                link = true;
            }
            data.truncate(data_len as usize);
            values.push((n, ty, data));
        }
        Ok(ParamsState { exists: true, link, subkeys, values })
    }

    /// 보안 설명자를 주며 새로 만든다. 이미 있으면 183(열지 않음)
    pub fn create(&self, sddl: &str) -> Result<(), u32> {
        let sd = Sd::parse(sddl)?;
        let sa = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd.0, bInheritHandle: 0 };
        let w = wide(&self.path);
        let mut h: HKEY = std::ptr::null_mut();
        let mut disp = 0u32;
        let r = unsafe { RegCreateKeyExW(self.root(), w.as_ptr(), 0, std::ptr::null(), 0, KEY_QUERY_VALUE | KEY_WOW64_64KEY, &sa, &mut h, &mut disp) };
        if r != 0 {
            return Err(r);
        }
        let _k = Key(h);
        if disp != REG_CREATED_NEW_KEY {
            return Err(ERROR_ALREADY_EXISTS);
        }
        Ok(())
    }

    /// 보안 설명자 덮어쓰기(주인·그룹은 SDDL에 있을 때만, `D:P`면 상속 끊음 — SD의 보호 표시 그대로).
    /// [NET-5g] `RegSetKeySecurity`로 **적힌 그대로** 건다(D-G1 (가)): 상위 보안 API는 DACL에 자동 상속 표시(`D:PAI`)를 붙이고
    /// 하위 키로 번져, 새로 만든 키(`create` — `D:P`)와 다른 글자를 남겨 맞춰 보기가 늘 실패했다(K-D2, net5g-cases L1·L3).
    pub fn set_sd(&self, sddl: &str) -> Result<(), u32> {
        let sd = Sd::parse(sddl)?;
        let (mut owner, mut group, mut dacl): (PSID, PSID, *mut ACL) = (std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
        let (mut d1, mut present, mut d3) = (0, 0, 0);
        unsafe {
            if GetSecurityDescriptorOwner(sd.0, &mut owner, &mut d1) == 0
                || GetSecurityDescriptorGroup(sd.0, &mut group, &mut d3) == 0
                || GetSecurityDescriptorDacl(sd.0, &mut present, &mut dacl, &mut d1) == 0
            {
                return Err(last_error());
            }
        }
        if present == 0 || dacl.is_null() {
            return Err(ERROR_INVALID_DATA);
        }
        let mut info = DACL_SECURITY_INFORMATION;
        let mut access = WRITE_DAC | READ_CONTROL;
        if !owner.is_null() {
            info |= OWNER_SECURITY_INFORMATION;
            access |= WRITE_OWNER;
        }
        if !group.is_null() {
            info |= GROUP_SECURITY_INFORMATION;
            access |= WRITE_OWNER;
        }
        let k = self.open(access)?;
        let r = unsafe { RegSetKeySecurity(k.0, info, sd.0) };
        if r != 0 {
            return Err(r);
        }
        Ok(())
    }

    pub fn delete_value(&self, name: &str) -> Result<(), u32> {
        let k = self.open(KEY_SET_VALUE)?;
        let w = wide(name);
        let r = unsafe { RegDeleteValueW(k.0, w.as_ptr()) };
        if r != 0 {
            return Err(r);
        }
        Ok(())
    }

    /// 주인·그룹·DACL SDDL
    pub fn sddl(&self) -> Result<String, u32> {
        let k = self.open(READ_CONTROL)?;
        let mut len = 4096u32;
        for _ in 0..3 {
            let mut buf = vec![0u8; len as usize];
            let r = unsafe { RegGetKeySecurity(k.0, SD_PARTS, buf.as_mut_ptr() as PSECURITY_DESCRIPTOR, &mut len) };
            if r == 0 {
                return sd_text(buf.as_mut_ptr() as PSECURITY_DESCRIPTOR, SD_PARTS);
            }
            if r != ERROR_INSUFFICIENT_BUFFER || len > MAX_BUF {
                return Err(r);
            }
        }
        Err(ERROR_INSUFFICIENT_BUFFER)
    }
}

/// [NET-5i] `Security` 키 읽기(net5i-cases J2·J3·J4·J9·J12, D-J2~D-J4 (가)) — 읽기 권한으로만 열고 쓰지 않는다.
/// 링크를 따라가지 않고 열어 없음(2)이면 없음, `SymbolicLinkValue`가 있으면(형과 상관없이) 링크 — 대상이 없는 링크도(K6).
/// 아니면 주인·그룹·DACL 글자(`ParamsKey::sddl`과 같은 OPEN_LINK·READ_CONTROL 읽기). 그 밖 오류는 번호 그대로(5 포함 — 판정이 실패로 봄)
pub fn security_key(root: usize, path: &str) -> SecurityKey {
    let k = match open_key(root as HKEY, path, REG_OPTION_OPEN_LINK, KEY_QUERY_VALUE) {
        Ok(k) => k,
        Err(ERROR_FILE_NOT_FOUND) => return SecurityKey::Missing,
        Err(e) => return SecurityKey::Error(e),
    };
    let name = wide("SymbolicLinkValue");
    let (mut ty, mut len) = (0u32, 0u32);
    let r = unsafe { RegQueryValueExW(k.0, name.as_ptr(), std::ptr::null(), &mut ty, std::ptr::null_mut(), &mut len) };
    match r {
        0 | ERROR_MORE_DATA => return SecurityKey::Link,
        ERROR_FILE_NOT_FOUND => {}
        e => return SecurityKey::Error(e),
    }
    drop(k);
    match ParamsKey::new(root, path).sddl() {
        Ok(t) => SecurityKey::Sddl(t),
        Err(e) => SecurityKey::Error(e),
    }
}

/// 실제 SCM(도우미가 관리자로 돌 때). 서비스 이름·계정·값은 등록 계획(`svc_plan`) 상수만
pub struct WinSetup {
    scm: SC_HANDLE,
    svc: SC_HANDLE,
    params: ParamsKey,
    /// pid_exe로 확인한 (PID, 실행 파일)
    seen: Option<(u32, String)>,
}

impl WinSetup {
    /// SCM 열기(관리자 아니면 5)
    pub fn open() -> Result<WinSetup, u32> {
        let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT | SC_MANAGER_CREATE_SERVICE) };
        if scm.is_null() {
            return Err(last_error());
        }
        Ok(WinSetup { scm, svc: std::ptr::null_mut(), params: ParamsKey::new(HKEY_LOCAL_MACHINE as usize, SERVICE_PARAMETERS), seen: None })
    }

    fn svc(&mut self) -> Result<SC_HANDLE, u32> {
        if self.svc.is_null() {
            let h = unsafe { OpenServiceW(self.scm, wide(SERVICE_NAME).as_ptr(), SERVICE_ALL_ACCESS) };
            if h.is_null() {
                return Err(last_error());
            }
            self.svc = h;
        }
        Ok(self.svc)
    }

    fn config2(&mut self, level: u32, info: *const c_void) -> Result<(), u32> {
        let h = self.svc()?;
        if unsafe { ChangeServiceConfig2W(h, level, info) } == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    /// QueryServiceConfig2W 결과 버퍼(8바이트 맞춤)
    fn query2(&mut self, level: u32) -> Result<Vec<u64>, u32> {
        let h = self.svc()?;
        let mut need = 0u32;
        unsafe { QueryServiceConfig2W(h, level, std::ptr::null_mut(), 0, &mut need) };
        if need == 0 || need > MAX_BUF {
            return Err(last_error());
        }
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        if unsafe { QueryServiceConfig2W(h, level, buf.as_mut_ptr() as *mut u8, need, &mut need) } == 0 {
            return Err(last_error());
        }
        Ok(buf)
    }
}

impl Drop for WinSetup {
    fn drop(&mut self) {
        unsafe {
            if !self.svc.is_null() {
                CloseServiceHandle(self.svc);
            }
            CloseServiceHandle(self.scm);
        }
    }
}

/// 서비스의 지금 그룹(QueryServiceConfigW — 못 읽으면 None)
fn current_group(h: SC_HANDLE) -> Option<String> {
    let mut need = 0u32;
    unsafe { QueryServiceConfigW(h, std::ptr::null_mut(), 0, &mut need) };
    if need == 0 || need > MAX_BUF {
        return None;
    }
    let mut buf = vec![0u64; (need as usize).div_ceil(8)];
    let qc = buf.as_mut_ptr() as *mut QUERY_SERVICE_CONFIGW;
    if unsafe { QueryServiceConfigW(h, qc, need, &mut need) } == 0 {
        return None;
    }
    Some(unsafe { from_pwstr((*qc).lpLoadOrderGroup) })
}

impl SetupOs for WinSetup {
    fn exists(&mut self) -> Result<bool, u32> {
        match self.svc() {
            Ok(_) => Ok(true),
            Err(ERROR_SERVICE_DOES_NOT_EXIST) => Ok(false),
            Err(e) => Err(e),
        }
    }

    fn create(&mut self, image_path: &str) -> Result<(), u32> {
        let empty = wide("");
        let h = unsafe {
            CreateServiceW(
                self.scm,
                wide(SERVICE_NAME).as_ptr(),
                wide(DISPLAY_NAME).as_ptr(),
                SERVICE_ALL_ACCESS,
                SERVICE_TYPE,
                START_TYPE,
                ERROR_CONTROL,
                wide(image_path).as_ptr(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null(),
                wide(ACCOUNT).as_ptr(),
                empty.as_ptr(),
            )
        };
        if h.is_null() {
            return Err(last_error());
        }
        self.svc = h;
        Ok(())
    }

    fn reconfigure(&mut self, image_path: &str) -> Result<(), u32> {
        let h = self.svc()?;
        let (empty, no_deps) = (wide(""), multi_wide(&[]));
        // [NET-11] 그룹 칸: 지금 그룹이 비었으면 NULL(안 바꿈 — 빈 Group 값을 만들지 않음), 아니면·못 읽으면 ""(되돌림)
        let current = current_group(h);
        let group = reconfigure_group(current.as_deref()).map(wide);
        let group_ptr = group.as_ref().map_or(std::ptr::null(), |g| g.as_ptr());
        let ok = unsafe {
            ChangeServiceConfigW(
                h,
                SERVICE_TYPE,
                START_TYPE,
                ERROR_CONTROL,
                wide(image_path).as_ptr(),
                group_ptr,
                std::ptr::null_mut(),
                no_deps.as_ptr(),
                wide(ACCOUNT).as_ptr(),
                empty.as_ptr(),
                wide(DISPLAY_NAME).as_ptr(),
            )
        };
        if ok == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    fn set_sd(&mut self, sddl: &str) -> Result<(), u32> {
        let h = self.svc()?;
        let sd = Sd::parse(sddl)?;
        if unsafe { SetServiceObjectSecurity(h, DACL_SECURITY_INFORMATION, sd.0) } == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    fn set_sid_type(&mut self, t: u32) -> Result<(), u32> {
        let info = SERVICE_SID_INFO { dwServiceSidType: t };
        self.config2(SERVICE_CONFIG_SERVICE_SID_INFO, &info as *const _ as *const c_void)
    }

    fn set_privileges(&mut self, p: &[&str]) -> Result<(), u32> {
        let mut m = multi_wide(p);
        let info = SERVICE_REQUIRED_PRIVILEGES_INFOW { pmszRequiredPrivileges: m.as_mut_ptr() };
        self.config2(SERVICE_CONFIG_REQUIRED_PRIVILEGES_INFO, &info as *const _ as *const c_void)
    }

    fn set_failure(&mut self, reset_secs: u32, delays_ms: &[u32]) -> Result<(), u32> {
        // 동작 목록 포인터는 비어 있어도 널이 아니게(널이면 "바꾸지 않음"), 명령·재부팅 글은 빈 글자(지움)
        let mut actions: Vec<SC_ACTION> = delays_ms.iter().map(|d| SC_ACTION { Type: SC_ACTION_RESTART, Delay: *d }).collect();
        actions.push(SC_ACTION { Type: 0, Delay: 0 });
        let (mut cmd, mut msg) = (wide(""), wide(""));
        let info = SERVICE_FAILURE_ACTIONSW {
            dwResetPeriod: reset_secs,
            lpRebootMsg: msg.as_mut_ptr(),
            lpCommand: cmd.as_mut_ptr(),
            cActions: delays_ms.len() as u32,
            lpsaActions: actions.as_mut_ptr(),
        };
        self.config2(SERVICE_CONFIG_FAILURE_ACTIONS, &info as *const _ as *const c_void)
    }

    fn set_failure_flag(&mut self, on: bool) -> Result<(), u32> {
        let info = SERVICE_FAILURE_ACTIONS_FLAG { fFailureActionsOnNonCrashFailures: on as i32 };
        self.config2(SERVICE_CONFIG_FAILURE_ACTIONS_FLAG, &info as *const _ as *const c_void)
    }

    fn params(&mut self) -> Result<ParamsState, u32> {
        self.params.state()
    }
    fn params_create(&mut self, sddl: &str) -> Result<(), u32> {
        self.params.create(sddl)
    }
    fn params_set_sd(&mut self, sddl: &str) -> Result<(), u32> {
        self.params.set_sd(sddl)
    }
    fn params_delete_value(&mut self, name: &str) -> Result<(), u32> {
        self.params.delete_value(name)
    }

    fn wer(&mut self, add: bool) -> Result<(), u32> {
        let name = wide(WER_VALUE);
        if add {
            let w = wide(WER_KEY);
            let mut h: HKEY = std::ptr::null_mut();
            let mut disp = 0u32;
            let r = unsafe { RegCreateKeyExW(HKEY_LOCAL_MACHINE, w.as_ptr(), 0, std::ptr::null(), 0, KEY_SET_VALUE | KEY_WOW64_64KEY, std::ptr::null(), &mut h, &mut disp) };
            if r != 0 {
                return Err(r);
            }
            let k = Key(h);
            let one = 1u32.to_le_bytes();
            let r = unsafe { RegSetValueExW(k.0, name.as_ptr(), 0, REG_DWORD, one.as_ptr(), 4) };
            if r != 0 {
                return Err(r);
            }
            Ok(())
        } else {
            let k = match open_key(HKEY_LOCAL_MACHINE, WER_KEY, 0, KEY_SET_VALUE) {
                Ok(k) => k,
                Err(ERROR_FILE_NOT_FOUND) => return Ok(()),
                Err(e) => return Err(e),
            };
            match unsafe { RegDeleteValueW(k.0, name.as_ptr()) } {
                0 | ERROR_FILE_NOT_FOUND => Ok(()),
                e => Err(e),
            }
        }
    }

    fn sddl_form(&mut self, sddl: &str) -> Result<String, u32> {
        sddl_form(sddl)
    }

    fn read_back(&mut self) -> Result<Config, u32> {
        let h = self.svc()?;
        let mut need = 0u32;
        unsafe { QueryServiceConfigW(h, std::ptr::null_mut(), 0, &mut need) };
        if need == 0 || need > MAX_BUF {
            return Err(last_error());
        }
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        let qc = buf.as_mut_ptr() as *mut QUERY_SERVICE_CONFIGW;
        if unsafe { QueryServiceConfigW(h, qc, need, &mut need) } == 0 {
            return Err(last_error());
        }
        let q = unsafe { &*qc };
        let mut c = Config {
            image_path: unsafe { from_pwstr(q.lpBinaryPathName) },
            service_type: q.dwServiceType,
            start_type: q.dwStartType,
            error_control: q.dwErrorControl,
            account: unsafe { from_pwstr(q.lpServiceStartName) },
            dependencies: unsafe { from_multi(q.lpDependencies) }.join(","),
            group: unsafe { from_pwstr(q.lpLoadOrderGroup) },
            ..Config::default()
        };
        let sid = self.query2(SERVICE_CONFIG_SERVICE_SID_INFO)?;
        c.sid_type = unsafe { (*(sid.as_ptr() as *const SERVICE_SID_INFO)).dwServiceSidType };
        let pr = self.query2(SERVICE_CONFIG_REQUIRED_PRIVILEGES_INFO)?;
        c.privileges = unsafe { from_multi((*(pr.as_ptr() as *const SERVICE_REQUIRED_PRIVILEGES_INFOW)).pmszRequiredPrivileges) };
        let fa = self.query2(SERVICE_CONFIG_FAILURE_ACTIONS)?;
        let f = unsafe { &*(fa.as_ptr() as *const SERVICE_FAILURE_ACTIONSW) };
        c.failure_reset = f.dwResetPeriod;
        c.failure_command = unsafe { from_pwstr(f.lpCommand) };
        if !f.lpsaActions.is_null() {
            let acts = unsafe { std::slice::from_raw_parts(f.lpsaActions, f.cActions as usize) };
            c.failure_actions = acts.iter().map(|a| (a.Type as u32, a.Delay)).collect();
        }
        let fl = self.query2(SERVICE_CONFIG_FAILURE_ACTIONS_FLAG)?;
        c.failure_noncrash = unsafe { (*(fl.as_ptr() as *const SERVICE_FAILURE_ACTIONS_FLAG)).fFailureActionsOnNonCrashFailures } != 0;
        let mut len = 0u32;
        unsafe { QueryServiceObjectSecurity(h, DACL_SECURITY_INFORMATION, std::ptr::null_mut(), 0, &mut len) };
        if len == 0 || len > MAX_BUF {
            return Err(last_error());
        }
        let mut sdb = vec![0u64; (len as usize).div_ceil(8)];
        if unsafe { QueryServiceObjectSecurity(h, DACL_SECURITY_INFORMATION, sdb.as_mut_ptr() as PSECURITY_DESCRIPTOR, len, &mut len) } == 0 {
            return Err(last_error());
        }
        c.service_sddl = sd_text(sdb.as_mut_ptr() as PSECURITY_DESCRIPTOR, DACL_SECURITY_INFORMATION)?;
        c.params_sddl = self.params.sddl()?;
        Ok(c)
    }

    fn start(&mut self) -> Result<(), u32> {
        let h = self.svc()?;
        if unsafe { StartServiceW(h, 0, std::ptr::null()) } == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    fn stop(&mut self) -> Result<(), u32> {
        let h = self.svc()?;
        let mut st: SERVICE_STATUS = unsafe { std::mem::zeroed() };
        if unsafe { ControlService(h, SERVICE_CONTROL_STOP, &mut st) } == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    fn status(&mut self) -> Result<Status, u32> {
        let h = self.svc()?;
        let mut s: SERVICE_STATUS_PROCESS = unsafe { std::mem::zeroed() };
        let mut need = 0u32;
        let size = std::mem::size_of::<SERVICE_STATUS_PROCESS>() as u32;
        if unsafe { QueryServiceStatusEx(h, SC_STATUS_PROCESS_INFO, &mut s as *mut _ as *mut u8, size, &mut need) } == 0 {
            return Err(last_error());
        }
        Ok(Status { state: s.dwCurrentState, pid: s.dwProcessId })
    }

    fn wait(&mut self, ms: u32) {
        std::thread::sleep(std::time::Duration::from_millis(ms as u64));
    }

    fn pid_exe(&mut self, pid: u32) -> Result<String, u32> {
        let p = pid_exe(pid)?;
        self.seen = Some((pid, p.clone()));
        Ok(p)
    }

    fn kill(&mut self, pid: u32) -> Result<(), u32> {
        let Some((seen_pid, seen_exe)) = self.seen.clone() else { return Err(ERROR_ACCESS_DENIED) };
        if seen_pid != pid {
            return Err(ERROR_ACCESS_DENIED);
        }
        enable_debug_privilege();
        let h = unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if h.is_null() {
            return Err(last_error());
        }
        let h = Handle(h);
        // 같은 핸들에서 다시 확인 — 그 사이 PID가 다른 프로그램에 재사용됐으면 끝내지 않음
        if !process_image(h.0)?.eq_ignore_ascii_case(&seen_exe) {
            return Err(ERROR_ACCESS_DENIED);
        }
        if unsafe { TerminateProcess(h.0, 1) } == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    fn delete(&mut self) -> Result<(), u32> {
        let h = self.svc()?;
        if unsafe { DeleteService(h) } == 0 {
            return Err(last_error());
        }
        Ok(())
    }

    fn stop_session(&mut self, name: &str) -> Result<(), u32> {
        match etw::stop_session(name) {
            0 => Ok(()),
            e => Err(e),
        }
    }

    /// [NET-5i] 기본 구현(없음)을 덮어씀 — HKLM의 실제 Security 키(J14 ②)
    fn security_key(&mut self) -> SecurityKey {
        security_key(HKEY_LOCAL_MACHINE as usize, &security_path())
    }
}
