// [NET-5g] 업데이트 길 Parameters SD 쓰기(K-D2) — 도우미와 같은 코드(ParamsKey)를 HKCU 시험 키에(일반 권한, 실제 OS).
// 사례 docs/ai/net5g-cases.md G3(두 길이 같은 글자)·G4(이미 `D:PAI`가 된 키도 바로잡음)·G6(SD 쓰기가 하위 키로 번지지 않음)·G10(시험이 거짓으로 통과하지 않게 — 실제 OS 글자).
// 결정 D-G1 (가)·D-G3 (가): 맞춰 보기는 글자 그대로이므로, 다시 읽은 SDDL이 `sddl_form(계획 꼴)`과 **글자 그대로** 같아야 한다.
// 계획 꼴은 parameters_sddl()과 같은 모양이되 주인·BA 자리에 이 사용자(일반 권한은 BA를 주인으로 못 둠 — G10).
// 시험 키는 늘 사용자 KA ACE를 두고 끝에 지운다(지우지 못하는 키를 남기지 않음 — 정리 확인 단언).
use sumun::core::svc_setup_win::{sddl_form, ParamsKey};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SetSecurityInfo, SE_REGISTRY_KEY};
use windows_sys::Win32::Security::{
    GetSecurityDescriptorDacl, GetSecurityDescriptorGroup, GetSecurityDescriptorOwner, GetTokenInformation, TokenUser, ACL, DACL_SECURITY_INFORMATION, GROUP_SECURITY_INFORMATION,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::System::Registry::{RegCloseKey, RegCreateKeyExW, RegDeleteKeyW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_ALL_ACCESS, KEY_READ};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";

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

/// parameters_sddl()과 같은 모양(주인·BA 자리 = 이 사용자)
fn plan(me: &str) -> String {
    format!("O:{me}G:SYD:P(A;;KA;;;SY)(A;;KA;;;{me})(A;;KR;;;BU)(A;;CCDCSWRPRC;;;{SVC})")
}

/// 상속 SD 그대로 보통 키 만들기(옛 판이 남긴 키·다른 도구가 만든 키 꼴)
fn create_plain(path: &str) {
    let mut h: HKEY = std::ptr::null_mut();
    let mut disp = 0u32;
    let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, std::ptr::null(), 0, KEY_ALL_ACCESS, std::ptr::null(), &mut h, &mut disp) };
    assert_eq!(r, 0, "시험 키 만들기 {path}");
    unsafe { RegCloseKey(h) };
}

/// 시험 준비 전용: 옛 도우미가 쓰던 SetSecurityInfo로 SD 걸기(주인·그룹은 SDDL에 있을 때만, protected면 상속 끊음).
/// 제품 코드가 아니라 "옛 판이 남긴 상태"(D:PAI, 상속 ACE + 자기 ACE)를 만드는 데만 쓴다
fn prepare_with_set_security_info(path: &str, sddl: &str, protected: bool) {
    unsafe {
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        assert!(ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(sddl).as_ptr(), 1, &mut sd, std::ptr::null_mut()) != 0, "SDDL 풀기 {sddl}");
        let (mut o, mut g, mut d): (PSID, PSID, *mut ACL) = (std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
        let (mut x, mut present) = (0, 0);
        GetSecurityDescriptorOwner(sd, &mut o, &mut x);
        GetSecurityDescriptorGroup(sd, &mut g, &mut x);
        GetSecurityDescriptorDacl(sd, &mut present, &mut d, &mut x);
        let mut info = DACL_SECURITY_INFORMATION;
        if !o.is_null() {
            info |= OWNER_SECURITY_INFORMATION;
        }
        if !g.is_null() {
            info |= GROUP_SECURITY_INFORMATION;
        }
        if protected {
            info |= PROTECTED_DACL_SECURITY_INFORMATION;
        }
        let mut h: HKEY = std::ptr::null_mut();
        assert_eq!(RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, 0x2_0000 | 0x4_0000 | 0x8_0000, &mut h), 0, "준비 열기 {path}");
        let r = SetSecurityInfo(h as HANDLE, SE_REGISTRY_KEY, info, o, g, d, std::ptr::null());
        RegCloseKey(h);
        windows_sys::Win32::Foundation::LocalFree(sd as _);
        assert_eq!(r, 0, "준비 SetSecurityInfo {path}");
    }
}

fn exists(path: &str) -> bool {
    let mut h: HKEY = std::ptr::null_mut();
    let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, KEY_READ, &mut h) };
    if r == 0 {
        unsafe { RegCloseKey(h) };
    }
    r != 2
}

/// 뒤에서부터 지움(하위 키 먼저)
struct Cleanup(Vec<String>);
impl Drop for Cleanup {
    fn drop(&mut self) {
        for p in self.0.iter().rev() {
            unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, wide(p).as_ptr()) };
        }
    }
}

fn base(tag: &str) -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos();
    format!(r"Software\sumun-net5g-test-{tag}-{}-{n:08x}", std::process::id())
}

#[test]
fn g3_g10_both_paths_leave_exactly_the_planned_sddl() {
    let me = me();
    let want = plan(&me);
    let form = sddl_form(&want).expect("계획 꼴");
    assert!(form.contains("D:P(") && !form.contains("D:PAI"), "긍정 전제: 계획 꼴은 보호 DACL, AI 표시 없음 — {form}");
    let root = base("g3");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push(root.clone());

    // 새 설치 길: 보안 속성으로 만듦
    let a = format!(r"{root}\a");
    let ka = ParamsKey::new(HKEY_CURRENT_USER as usize, &a);
    ka.create(&want).expect("만들기");
    c.0.push(a.clone());
    assert_eq!(ka.sddl().expect("읽기"), form, "새 설치 길 = 계획 꼴(긍정 전제 — 지금도 맞음)");

    // 업데이트 길: 상속 SD 그대로인 이미 있는 키에 SD 다시 걸기
    let b = format!(r"{root}\b");
    create_plain(&b);
    c.0.push(b.clone());
    let kb = ParamsKey::new(HKEY_CURRENT_USER as usize, &b);
    assert_ne!(kb.sddl().unwrap(), form, "전제: 걸기 전 상속 SD는 계획과 다름");
    kb.set_sd(&want).expect("SD 다시 걸기");
    assert_eq!(kb.sddl().expect("읽기"), form, "업데이트 길(상속 SD 키) = 새 설치 길과 같은 글자(G3)");

    // 업데이트를 두 번: 새 설치 길로 만든 키에 다시 걸기
    ka.set_sd(&want).expect("SD 다시 걸기");
    assert_eq!(ka.sddl().expect("읽기"), form, "만든 키에 다시 걸어도 같은 글자(G3)");

    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}

#[test]
fn g4_key_already_left_with_pai_is_brought_back_to_the_plan() {
    let me = me();
    let want = plan(&me);
    let form = sddl_form(&want).unwrap();
    let root = base("g4");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push(root.clone());
    let p = format!(r"{root}\p");
    let k = ParamsKey::new(HKEY_CURRENT_USER as usize, &p);
    // NET-5d 실패 뒤 꼴: 옛 도우미 길(SetSecurityInfo)로 계획 SD를 건 키(보안 속성으로 만들면 AI가 붙지 않음)
    create_plain(&p);
    c.0.push(p.clone());
    prepare_with_set_security_info(&p, &want, true);
    assert!(k.sddl().unwrap().contains("D:PAI("), "전제: 키가 D:PAI — {}", k.sddl().unwrap());
    k.set_sd(&want).expect("SD 다시 걸기");
    assert_eq!(k.sddl().expect("읽기"), form, "이미 PAI가 된 키도 계획 꼴로(G4 — 실패한 업데이트 뒤 다시 설치하면 회복)");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}

#[test]
fn g6_setting_the_parameters_sd_does_not_rewrite_a_subkey() {
    let me = me();
    let want = plan(&me);
    let root = base("g6");
    let mut c = Cleanup(vec![]);
    create_plain(&root);
    c.0.push(root.clone());
    let p = format!(r"{root}\p");
    create_plain(&p);
    c.0.push(p.clone());
    // 하위 키: 부모에서 받은 상속 ACE + 자기 ACE(사용자 KA — 번져도 지울 수 있게)
    // (상속 SD로 만든 뒤 보호 없이 자기 ACE를 더함 — set_sd 구현과 상관없는 준비)
    let s = format!(r"{p}\sub");
    let ks = ParamsKey::new(HKEY_CURRENT_USER as usize, &s);
    create_plain(&s);
    c.0.push(s.clone());
    prepare_with_set_security_info(&s, &format!("D:(A;;KA;;;{me})"), false);
    let before = ks.sddl().expect("하위 키 SD");
    assert!(before.contains("ID;"), "긍정 전제: 하위 키가 부모에서 받은 상속 ACE를 가짐(번지면 바뀜) — {before}");
    ParamsKey::new(HKEY_CURRENT_USER as usize, &p).set_sd(&want).expect("부모 SD 걸기");
    let after = ks.sddl().expect("하위 키 SD");
    assert_eq!(after, before, "Parameters SD 쓰기가 하위 키로 번지지 않음(G6)");
    drop(c);
    assert!(!exists(&root), "시험 키 정리됨");
}
