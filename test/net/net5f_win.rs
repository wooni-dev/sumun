// [NET-5f] Security 자기 시험 실제 OS(HKCU 시험 키, 일반 권한) — 사례 docs/ai/net5f-cases.md T1·T5·T10·T19, 결정 D-T1 (다)·D-T7 (가).
// HKCU에서는 부정 사례만 만든다: OWNER RIGHTS ACE로 주인의 숨은 읽기 제어를 없앤 "쓰기만 되는 Security"(검토자 K5)와 링크 Security(K6).
// 아무 권한도 없는 "깨끗한 못 읽음"은 지울 수 없어 만들지 않는다 — 그 긍정 전제는 net5f_judge(순수). 시험 뒤 시험 앞머리 키 0.
use std::sync::{Arc, Mutex};
use sumun::core::key_acl::{judge_keys_after_scm, Probe, SecurityTest};
use sumun::core::reg_store::{probe_security, RegStore};
use sumun::core::trace_record::CODE_KEY_UNSAFE;
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, TOKEN_QUERY, TOKEN_USER};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteKeyW, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, RegSetKeySecurity, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
    KEY_ALL_ACCESS, KEY_CREATE_LINK, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, REG_OPTION_CREATE_LINK, REG_OPTION_NON_VOLATILE, REG_OPTION_OPEN_LINK,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const DELETE: u32 = 0x1_0000;
const REG_LINK: u32 = 6;
const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const TEST_HEAD: &str = r"Software\sumun-net5f-test";

#[link(name = "ntdll")]
extern "system" {
    fn NtDeleteKey(h: HKEY) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn create(path: &str) {
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe {
        RegCreateKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, std::ptr::null(), REG_OPTION_NON_VOLATILE, KEY_ALL_ACCESS, std::ptr::null(), &mut h, std::ptr::null_mut())
    };
    assert_eq!(r, 0, "만들기 {path}");
    unsafe { RegCloseKey(h) };
}

fn set_dacl(path: &str, sddl: &str) {
    let mut h: HKEY = std::ptr::null_mut();
    assert_eq!(unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, 0x4_0000, &mut h) }, 0, "WRITE_DAC 열기 {path}");
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    assert_ne!(unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(sddl).as_ptr(), SDDL_REVISION_1, &mut sd, std::ptr::null_mut()) }, 0, "SD 글자 {sddl}");
    let r = unsafe { RegSetKeySecurity(h, DACL_SECURITY_INFORMATION, sd) };
    unsafe {
        LocalFree(sd as _);
        RegCloseKey(h);
    }
    assert_eq!(r, 0, "DACL 걸기 {sddl}");
}

fn exists(path: &str) -> bool {
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, 0x2_0019, &mut h) };
    if r == 0 {
        unsafe { RegCloseKey(h) };
    }
    r != 2
}

fn my_sid() -> String {
    let mut t: HANDLE = std::ptr::null_mut();
    assert_ne!(unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut t) }, 0);
    let mut buf = vec![0u64; 128];
    let mut n = 0u32;
    assert_ne!(unsafe { GetTokenInformation(t, TokenUser, buf.as_mut_ptr() as _, 1024, &mut n) }, 0);
    unsafe { CloseHandle(t) };
    let tu = unsafe { &*(buf.as_ptr() as *const TOKEN_USER) };
    let mut p: *mut u16 = std::ptr::null_mut();
    assert_ne!(unsafe { ConvertSidToStringSidW(tu.User.Sid, &mut p) }, 0);
    let mut len = 0;
    while unsafe { *p.add(len) } != 0 {
        len += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) });
    unsafe { LocalFree(p as _) };
    s
}

struct TestKey(String);
impl TestKey {
    fn new(tag: &str) -> TestKey {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let k = TestKey(format!(r"{TEST_HEAD}-{tag}-{nanos}"));
        create(&k.0);
        k
    }
    fn p(&self, rest: &str) -> String {
        format!(r"{}\{rest}", self.0)
    }
    // 하위 키 하나 지우기(DELETE만 있으면 됨 — OW ACE가 남겨 둠)
    fn delete_child(&self, parent: &str, name: &str) {
        let mut h: HKEY = std::ptr::null_mut();
        assert_eq!(unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide(&self.p(parent)).as_ptr(), 0, KEY_ALL_ACCESS, &mut h) }, 0);
        let r = unsafe { RegDeleteKeyW(h, wide(name).as_ptr()) };
        unsafe { RegCloseKey(h) };
        assert_eq!(r, 0, "지우기 {parent}\\{name}");
    }
}
impl Drop for TestKey {
    fn drop(&mut self) {
        del_tree(&self.0);
    }
}

// 시험이 중간에 멈춰도 키를 남기지 않는 정리(INFRA-43): 링크는 OPEN_LINK로 열어 NtDeleteKey,
// 아니면 열거되는 하위 키를 먼저 지우고 DELETE만으로 RegDeleteKeyW(주인 숨은 권한을 없앤 키도 지워짐).
fn del_tree(path: &str) {
    unsafe {
        let mut h: HKEY = std::ptr::null_mut();
        if RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), REG_OPTION_OPEN_LINK, KEY_QUERY_VALUE | DELETE, &mut h) == 0 {
            let link = RegQueryValueExW(h, wide("SymbolicLinkValue").as_ptr(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) == 0;
            if link {
                NtDeleteKey(h);
                RegCloseKey(h);
                return;
            }
            RegCloseKey(h);
        }
        let mut names = Vec::new();
        if RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), REG_OPTION_OPEN_LINK, KEY_ENUMERATE_SUB_KEYS, &mut h) == 0 {
            let mut buf = [0u16; 256];
            let mut i = 0u32;
            loop {
                let mut n = buf.len() as u32;
                let r = RegEnumKeyExW(h, i, buf.as_mut_ptr(), &mut n, std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
                if r != 0 {
                    break;
                }
                names.push(String::from_utf16_lossy(&buf[..n as usize]));
                i += 1;
            }
            RegCloseKey(h);
        }
        for n in names {
            del_tree(&format!(r"{path}\{n}"));
        }
        RegDeleteKeyW(HKEY_CURRENT_USER, wide(path).as_ptr());
    }
}

fn svc_ok() -> Probe {
    Probe::Seen {
        sddl: "O:BAG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)".to_string(),
        granted: 0x20019,
    }
}
fn par_ok() -> Probe {
    Probe::Seen { sddl: format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;{SVC})"), granted: 0x2001B }
}

#[test]
fn t1_write_only_security_is_seen_as_denied_and_writable() {
    let k = TestKey::new("t1");
    // (모양, OW ACE 말고 준 것, 열려야 할 쓰기 비트)
    for (name, extra, bit) in [("wdc", "(A;;DC;;;WD)", 0x2u32), ("lc_only", "(A;;LC;;;WD)", 0x4), ("opaque", "", DELETE)] {
        create(&k.p(&format!(r"{name}\Security")));
        let sec = k.p(&format!(r"{name}\Security"));
        set_dacl(&sec, &format!("D:P(A;;SD;;;OW){extra}"));
        let (probe, test) = probe_security(HKEY_CURRENT_USER, &sec);
        assert_eq!(probe, Probe::Unreadable(5), "{name}: 읽기 제어 못 함");
        assert_ne!(test.opened & bit, 0, "{name}: 자기 시험이 쓰기 비트 {bit:#x}를 잡음 — {test:?}");
        assert!(!test.link, "{name}: 링크 아님");
        assert_eq!(judge_keys_after_scm(&svc_ok(), &probe, &test, &par_ok()), Err(CODE_KEY_UNSAFE), "{name}: 거부");
        k.delete_child(name, "Security");
        assert!(!exists(&sec), "{name}: 시험 키 지워짐");
    }
    // 긍정 전제: 내가 주인인 보통 키 — 읽히고 링크 아님, 쓰기 비트가 다 열림(자기 시험이 실제로 열어 봄)
    create(&k.p(r"plain\Security"));
    let (probe, test) = probe_security(HKEY_CURRENT_USER, &k.p(r"plain\Security"));
    assert!(matches!(probe, Probe::Seen { .. }), "보통 키 읽힘: {probe:?}");
    assert_eq!(test.opened & 0xD_0026, 0xD_0026, "보통 키 쓰기 비트: {test:?}");
    assert!(!test.link, "보통 키는 링크 아님");
    let base = k.0.clone();
    drop(k);
    assert!(!exists(&base), "시험 키 0");
}

#[test]
fn t5_link_security_is_detected() {
    let k = TestKey::new("t5");
    create(&k.p("target"));
    create(&k.p("svc"));
    // svc\Security = target으로 가는 링크
    let link = k.p(r"svc\Security");
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            wide(&link).as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_CREATE_LINK | REG_OPTION_NON_VOLATILE,
            KEY_ALL_ACCESS | KEY_CREATE_LINK,
            std::ptr::null(),
            &mut h,
            std::ptr::null_mut(),
        )
    };
    assert_eq!(r, 0, "링크 만들기");
    let to: Vec<u16> = format!(r"\REGISTRY\USER\{}\{}", my_sid(), k.p("target")).encode_utf16().collect();
    let r = unsafe { RegSetValueExW(h, wide("SymbolicLinkValue").as_ptr(), 0, REG_LINK, to.as_ptr() as *const u8, (to.len() * 2) as u32) };
    unsafe { RegCloseKey(h) };
    assert_eq!(r, 0, "링크 값");
    let (_, test) = probe_security(HKEY_CURRENT_USER, &link);
    assert!(test.link, "링크 Security를 알아봄: {test:?}");
    assert_eq!(judge_keys_after_scm(&svc_ok(), &Probe::Unreadable(5), &test, &par_ok()), Err(CODE_KEY_UNSAFE));
    // 긍정 전제: 링크 아닌 키는 거짓
    let (_, plain) = probe_security(HKEY_CURRENT_USER, &k.p("target"));
    assert!(!plain.link, "링크 아닌 키: {plain:?}");
    // 링크 키만 지움(대상은 남음)
    let mut l: HKEY = std::ptr::null_mut();
    assert_eq!(unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide(&link).as_ptr(), REG_OPTION_OPEN_LINK, DELETE, &mut l) }, 0);
    let st = unsafe { NtDeleteKey(l) };
    unsafe { RegCloseKey(l) };
    assert_eq!(st, 0, "링크 지우기");
    assert!(exists(&k.p("target")), "대상은 남음");
    let base = k.0.clone();
    drop(k);
    assert!(!exists(&base), "시험 키 0");
}

#[test]
fn t10_reg_store_after_scm_passes_self_test_to_judge() {
    let k = TestKey::new("t10");
    create(&k.p(r"svc\Parameters"));
    create(&k.p(r"svc\Security"));
    set_dacl(&k.p(r"svc\Security"), "D:P(A;;SD;;;OW)(A;;DC;;;WD)");
    let seen_by_judge: Arc<Mutex<Vec<(String, SecurityTest)>>> = Arc::default();
    let log = seen_by_judge.clone();
    let judge = move |_: &Probe, b: &Probe, t: &SecurityTest, _: &Probe| {
        log.lock().unwrap().push((format!("{b:?}"), *t));
        Ok(())
    };
    let mut s = RegStore::at(HKEY_CURRENT_USER, &k.p(r"svc\Parameters"));
    assert_eq!(s.check_after_scm_with(&judge), Ok(()));
    let got = seen_by_judge.lock().unwrap().clone();
    assert_eq!(got.len(), 1, "판정 1번");
    assert_eq!(got[0].0, "Unreadable(5)", "Security 못 읽음 그대로 넘김");
    assert_ne!(got[0].1.opened & 0x2, 0, "Security 자기 시험이 값 쓰기를 잡아 넘김: {:?}", got[0].1);
    // 실제 판정: 이 HKCU 판은 거부(서비스 키 주인이 사람 계정이라 먼저 거부되더라도 통과는 아님)
    assert!(s.check_after_scm().is_err(), "HKCU 판 통과 아님");
    k.delete_child("svc", "Security");
    drop(s);
    drop(k);
}
