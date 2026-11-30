//! [NET-3e] 레지스트리 기록 저장소(Windows) — 사례 docs/ai/net3e-cases.md R3·R5·R6(K6)·R8·R9·R12.
//! - 키를 **열기만** 한다(`RegOpenKeyExW`) — 만들지 않는다(R3: 수집기가 만든 키는 주인이 LOCAL SERVICE라 이웃이 다시 쓸 수 있음).
//! - 읽기는 `RegQueryValueExW` 한 번, 상한 크기 버퍼로: 크기를 먼저 묻지 않아 경쟁이 없고(K11), 넘으면 234 → `TooBig`(본문 안 읽음 — R8).
//!   펼치는 판독기(`RegGetValueW`)를 쓰지 않는다(K6). 형은 그대로 돌려주고 해석에서 거른다.
//! - 쓰기는 `RegSetValueExW`(REG_MULTI_SZ) 하나. Flush 없음(D-R2). 실패하면 다른 장소로 물러나지 않는다(R5).
use crate::core::trace_record::{Store, Value, MAX_BYTES, REG_MULTI_SZ, SERVICE_PARAMETERS, VALUE_NAME};
use windows_sys::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_SET_VALUE};

const ERROR_FILE_NOT_FOUND: u32 = 2;
const ERROR_MORE_DATA: u32 = 234;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

pub struct RegStore {
    root: usize,
    path: Vec<u16>,
}

impl RegStore {
    /// 서비스 기록 자리(HKLM — 설치기가 만든 Parameters 키)
    pub fn service() -> RegStore {
        RegStore::at(HKEY_LOCAL_MACHINE, SERVICE_PARAMETERS)
    }

    /// 다른 키(시험 — HKCU 시험 키)
    pub fn at(root: HKEY, path: &str) -> RegStore {
        RegStore { root: root as usize, path: wide(path) }
    }

    fn open(&self, access: u32) -> Result<Key, u32> {
        let mut h: HKEY = std::ptr::null_mut();
        let r = unsafe { RegOpenKeyExW(self.root as HKEY, self.path.as_ptr(), 0, access, &mut h) };
        if r != 0 {
            return Err(r);
        }
        Ok(Key(h))
    }
}

struct Key(HKEY);
impl Drop for Key {
    fn drop(&mut self) {
        unsafe { RegCloseKey(self.0) };
    }
}

impl Store for RegStore {
    fn read(&mut self) -> Result<Value, u32> {
        let k = self.open(KEY_QUERY_VALUE)?;
        let name = wide(VALUE_NAME);
        let mut buf = vec![0u8; MAX_BYTES];
        let mut len = MAX_BYTES as u32;
        let mut ty = 0u32;
        let r = unsafe { RegQueryValueExW(k.0, name.as_ptr(), std::ptr::null(), &mut ty, buf.as_mut_ptr(), &mut len) };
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
        let k = self.open(KEY_SET_VALUE)?;
        let name = wide(VALUE_NAME);
        let r = unsafe { RegSetValueExW(k.0, name.as_ptr(), 0, REG_MULTI_SZ, bytes.as_ptr(), bytes.len() as u32) };
        if r == 0 {
            Ok(())
        } else {
            Err(r)
        }
    }
}
