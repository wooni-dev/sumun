// [NET-5i] 도우미의 Security 키 읽기 함수(`svc_setup_win::security_key`)를 HKCU 시험 키에(일반 권한, 실제 OS).
// 사례 docs/ai/net5i-cases.md J2(링크 — 대상 있음·없음, K6)·J3(읽기 제어 없음 5, K5)·J4(없음)·J9(큰 SD 글자 안 잘림, K9)·J12(읽기만 — 전후 SD·값 그대로)·
// J14 ①(실제 구현이 값을 채움 — D-J6 (다)의 약점 막기). 결정 D-J2 (가)·D-J3 (가)·D-J4 (가).
// 판정 결과는 단언하지 않는다(J17 — 주인이 ME라 Security 판정은 늘 실패). 읽은 결과의 갈래와 글자만 본다.
// 시험 키는 끝에 지운다(링크는 OPEN_LINK + NtDeleteKey, 읽기 제어를 뺀 키는 주인 WRITE_DAC로 되돌린 뒤) — 정리 확인 단언.
use sumun::core::svc_install::SecurityKey;
use sumun::core::svc_setup_win::{security_key, ParamsKey};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW};
use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, TOKEN_QUERY, TOKEN_USER};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteKeyW, RegOpenKeyExW, RegSetKeySecurity, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_ALL_ACCESS, KEY_READ,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const REG_OPTION_VOLATILE: u32 = 1;
const REG_OPTION_CREATE_LINK: u32 = 2;
const REG_OPTION_OPEN_LINK: u32 = 8;
const KEY_CREATE_LINK: u32 = 0x20;
const DELETE: u32 = 0x1_0000;
const WRITE_DAC: u32 = 0x4_0000;
const REG_LINK: u32 = 6;
const REG_BINARY: u32 = 3;

#[link(name = "ntdll")]
extern "system" {
    fn NtDeleteKey(h: HKEY) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn me() -> String {
    unsafe {
        let mut t: HANDLE = std::ptr::null_mut();
        assert!(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut t) != 0, "토큰 열기");
        let mut buf = vec![0u8; 256];
        let mut len = 0u32;
        assert!(GetTokenInformation(t, TokenUser, buf.as_mut_ptr() as _, buf.len() as u32, &mut len) != 0, "토큰 사용자");
        CloseHandle(t);
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut p: *mut u16 = std::ptr::null_mut();
        assert!(ConvertSidToStringSidW(tu.User.Sid, &mut p) != 0, "SID 글자");
        let mut n = 0;
        while *p.add(n) != 0 {
            n += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
        windows_sys::Win32::Foundation::LocalFree(p as _);
        s
    }
}

fn create(path: &str, options: u32, access: u32) -> HKEY {
    let mut h: HKEY = std::ptr::null_mut();
    let mut disp = 0u32;
    let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, std::ptr::null(), options, access, std::ptr::null(), &mut h, &mut disp) };
    assert_eq!(r, 0, "시험 키 만들기 {path}");
    h
}

fn create_plain(path: &str) {
    unsafe { RegCloseKey(create(path, 0, KEY_ALL_ACCESS)) };
}

fn set_value(h: HKEY, name: &str, ty: u32, data: &[u8]) {
    let r = unsafe { RegSetValueExW(h, wide(name).as_ptr(), 0, ty, data.as_ptr(), data.len() as u32) };
    assert_eq!(r, 0, "값 쓰기 {name}");
}

/// 링크 키(휘발성)를 만들어 대상 경로(HKCU 아래)를 가리킴
fn create_link(path: &str, target_under_hkcu: &str, me: &str) {
    let h = create(path, REG_OPTION_VOLATILE | REG_OPTION_CREATE_LINK, KEY_ALL_ACCESS | KEY_CREATE_LINK);
    let t: Vec<u8> = format!(r"\REGISTRY\USER\{me}\{target_under_hkcu}").encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    set_value(h, "SymbolicLinkValue", REG_LINK, &t);
    unsafe { RegCloseKey(h) };
}

/// 열린 WRITE_DAC 핸들 없이 DACL만 바꿈(시험 준비·정리 전용)
fn set_dacl(path: &str, sddl: &str) {
    unsafe {
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        assert!(ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(sddl).as_ptr(), 1, &mut sd, std::ptr::null_mut()) != 0, "SDDL 풀기 {sddl}");
        let mut h: HKEY = std::ptr::null_mut();
        let r = RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, WRITE_DAC, &mut h);
        assert_eq!(r, 0, "WRITE_DAC 열기 {path}");
        let r = RegSetKeySecurity(h, DACL_SECURITY_INFORMATION, sd);
        RegCloseKey(h);
        windows_sys::Win32::Foundation::LocalFree(sd as _);
        assert_eq!(r, 0, "DACL 걸기 {path}");
    }
}

fn exists(path: &str) -> bool {
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), REG_OPTION_OPEN_LINK, KEY_READ, &mut h) };
    if r == 0 {
        unsafe { RegCloseKey(h) };
    }
    r != 2
}

/// 뒤에서부터 지움. (경로, 링크인가, 정리 전 되돌릴 DACL)
struct Cleanup(Vec<(String, bool, Option<String>)>);
impl Drop for Cleanup {
    fn drop(&mut self) {
        for (p, link, restore) in self.0.iter().rev() {
            unsafe {
                if let Some(d) = restore {
                    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
                    if ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(d).as_ptr(), 1, &mut sd, std::ptr::null_mut()) != 0 {
                        let mut h: HKEY = std::ptr::null_mut();
                        if RegOpenKeyExW(HKEY_CURRENT_USER, wide(p).as_ptr(), 0, WRITE_DAC, &mut h) == 0 {
                            RegSetKeySecurity(h, DACL_SECURITY_INFORMATION, sd);
                            RegCloseKey(h);
                        }
                        windows_sys::Win32::Foundation::LocalFree(sd as _);
                    }
                }
                if *link {
                    let mut h: HKEY = std::ptr::null_mut();
                    if RegOpenKeyExW(HKEY_CURRENT_USER, wide(p).as_ptr(), REG_OPTION_OPEN_LINK, DELETE, &mut h) == 0 {
                        NtDeleteKey(h);
                        RegCloseKey(h);
                    }
                } else {
                    RegDeleteKeyW(HKEY_CURRENT_USER, wide(p).as_ptr());
                }
            }
        }
    }
}

fn base(tag: &str) -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos();
    format!(r"Software\sumun-net5i-test-{tag}-{}-{n:08x}", std::process::id())
}

fn hkcu() -> usize {
    HKEY_CURRENT_USER as usize
}

#[test]
fn w1_j14_j12_present_key_returns_its_sddl_and_reading_changes_nothing() {
    let me = me();
    let root = base("w1");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push((root.clone(), false, None));
    let p = format!(r"{root}\Security");
    let k = ParamsKey::new(hkcu(), &p);
    k.create(&format!("O:{me}G:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;{me})")).expect("SCM 꼴(BA 자리 = 이 사용자) Security 만들기");
    c.0.push((p.clone(), false, None));
    let h = create(&p, 0, KEY_ALL_ACCESS);
    set_value(h, "Security", REG_BINARY, &[1, 0, 4, 0x80]);
    unsafe { RegCloseKey(h) };
    let before_sd = k.sddl().expect("SD 읽기");
    let before_state = k.state().expect("값 목록");
    assert!(before_sd.contains("D:P(") && before_sd.starts_with(&format!("O:{me}")), "긍정 전제: 만든 SD — {before_sd}");

    let got = security_key(hkcu(), &p);
    assert_eq!(got, SecurityKey::Sddl(before_sd.clone()), "있는 키 → 주인·그룹·DACL 글자(실제 구현이 값을 채움 — J14 ①)");
    assert_eq!(k.sddl().unwrap(), before_sd, "읽은 뒤 SD 그대로(J12)");
    assert_eq!(k.state().unwrap(), before_state, "읽은 뒤 값 그대로(J12)");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}

#[test]
fn w2_j4_missing_key_is_missing() {
    let root = base("w2");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push((root.clone(), false, None));
    let p = format!(r"{root}\Security");
    assert!(!exists(&p), "전제: 키 없음");
    assert_eq!(security_key(hkcu(), &p), SecurityKey::Missing, "진짜 없음 → Missing(D-J3 (가))");
    create_plain(&p);
    c.0.push((p.clone(), false, None));
    assert!(matches!(security_key(hkcu(), &p), SecurityKey::Sddl(_)), "긍정 전제: 만든 뒤에는 글자");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}

#[test]
fn w3_j2_link_key_is_link_whether_or_not_its_target_exists() {
    let me = me();
    let root = base("w3");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push((root.clone(), false, None));
    let target = format!(r"{root}\target");
    create_plain(&target);
    c.0.push((target.clone(), false, None));
    assert!(matches!(security_key(hkcu(), &target), SecurityKey::Sddl(_)), "긍정 전제: 보통 키는 글자");

    let a = format!(r"{root}\a");
    let a_sec = format!(r"{a}\Security");
    create_plain(&a);
    c.0.push((a.clone(), false, None));
    create_link(&a_sec, &target, &me);
    c.0.push((a_sec.clone(), true, None));
    assert_eq!(security_key(hkcu(), &a_sec), SecurityKey::Link, "대상 있는 링크 → Link(J2 ⓐ — 대상이 깨끗해도)");

    let b = format!(r"{root}\b");
    let b_sec = format!(r"{b}\Security");
    create_plain(&b);
    c.0.push((b.clone(), false, None));
    create_link(&b_sec, &format!(r"{root}\nowhere"), &me);
    c.0.push((b_sec.clone(), true, None));
    assert!(!exists(&format!(r"{root}\nowhere")), "전제: 링크 대상 없음");
    assert_eq!(security_key(hkcu(), &b_sec), SecurityKey::Link, "대상 없는 링크 → Link(J2 ⓒ — 없음으로 통과하지 않음, K6)");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}

#[test]
fn w4_j3_key_without_read_control_is_error_5() {
    let me = me();
    let root = base("w4");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push((root.clone(), false, None));
    let p = format!(r"{root}\Security");
    create_plain(&p);
    let restore = format!("D:(A;;KA;;;{me})");
    c.0.push((p.clone(), false, Some(restore.clone())));
    // 주인(이 사용자)의 숨은 권한을 OWNER RIGHTS로 WRITE_DAC만 남김 → 읽기 제어 없음(K5), 정리 때 DACL을 되돌릴 수 있음
    set_dacl(&p, "D:P(A;;KA;;;SY)(A;;WD;;;OW)");
    assert_eq!(security_key(hkcu(), &p), SecurityKey::Error(5), "관리자도 못 읽는 꼴 → Error(5)(D-J4 (가) — 5도 실패 쪽)");
    set_dacl(&p, &restore);
    assert!(matches!(security_key(hkcu(), &p), SecurityKey::Sddl(_)), "긍정 전제: 읽기를 되돌리면 글자");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}

#[test]
fn w5_j9_large_sd_text_is_not_truncated() {
    let me = me();
    let root = base("w5");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push((root.clone(), false, None));
    let p = format!(r"{root}\Security");
    let aces: String = (0..800).map(|i| format!("(A;;KR;;;S-1-5-21-1000000001-2000000002-3000000003-{})", 100000 + i)).collect();
    let k = ParamsKey::new(hkcu(), &p);
    k.create(&format!("O:{me}G:SYD:P(A;;KA;;;{me}){aces}")).expect("큰 SD 키 만들기");
    c.0.push((p.clone(), false, None));
    let want = k.sddl().expect("SD 읽기");
    assert!(want.len() > 30_000 && want.contains("-100799)"), "긍정 전제: 큰 글자 — {}", want.len());
    assert_eq!(security_key(hkcu(), &p), SecurityKey::Sddl(want), "큰 SD도 글자 그대로(잘림 0)");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}
