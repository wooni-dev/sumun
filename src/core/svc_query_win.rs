//! [NET-5b] 실제 SCM 호출(Windows): 자기 서비스 SD 질의와 비트별 열기. 판정·차례는 `svc_acl`(사례 docs/ai/net5b-cases.md S12·S13·S16·S17).
//! - 이 PC의 SCM에만 묻는다(기계 이름·DB 이름 없음 — S17). 연결 권한은 SC_MANAGER_CONNECT 하나.
//! - 질의는 주인·DACL만(SACL·레이블은 특권이 필요하고 판정에 쓰지 않음 — S11). 글자 변환은 `reg_store`와 같은 함수.
//! - 서비스 핸들로 부르는 호출은 SD 질의와 닫기뿐이다(자기 시험 핸들은 열리면 바로 닫음 — S13).
use crate::core::reg_store::{impersonating, sd_text};
use crate::core::svc_acl::ScmOs;
use std::ffi::c_void;
use windows_sys::Win32::Foundation::GetLastError;
use windows_sys::Win32::Security::{DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR};
use windows_sys::Win32::System::Services::{CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceObjectSecurity, SC_HANDLE, SC_MANAGER_CONNECT};

const ERROR_INSUFFICIENT_BUFFER: u32 = 122;

pub struct WinScm;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

impl ScmOs for WinScm {
    fn impersonating(&mut self) -> bool {
        impersonating()
    }

    fn connect(&mut self) -> Result<usize, u32> {
        let h = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
        if h.is_null() {
            return Err(unsafe { GetLastError() });
        }
        Ok(h as usize)
    }

    fn open(&mut self, scm: usize, name: &str, access: u32) -> Result<usize, u32> {
        let h = unsafe { OpenServiceW(scm as SC_HANDLE, wide(name).as_ptr(), access) };
        if h.is_null() {
            return Err(unsafe { GetLastError() });
        }
        Ok(h as usize)
    }

    fn query(&mut self, svc: usize, cap: u32) -> Result<String, (u32, u32)> {
        let info = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
        let mut buf = vec![0u64; (cap as usize).div_ceil(8).max(1)];
        let mut need = 0u32;
        let ok = unsafe { QueryServiceObjectSecurity(svc as SC_HANDLE, info, buf.as_mut_ptr() as PSECURITY_DESCRIPTOR, cap, &mut need) };
        if ok == 0 {
            let e = unsafe { GetLastError() };
            return Err((e, if e == ERROR_INSUFFICIENT_BUFFER { need } else { 0 }));
        }
        sd_text(buf.as_mut_ptr() as *mut c_void, info).map_err(|e| (e, 0))
    }

    fn close(&mut self, h: usize) {
        unsafe { CloseServiceHandle(h as SC_HANDLE) };
    }
}
