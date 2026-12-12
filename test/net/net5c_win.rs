// [NET-5c] 등록 도우미의 Windows 쪽을 일반 권한으로 볼 수 있는 몫(실제 OS).
// - w1 Parameters 키 다루기(I13·D-I11): 도우미와 같은 코드(ParamsKey)를 HKCU 시험 키에 — SD를 주며 만들기·이미 있으면 실패·상태(값·하위 키·링크)·SD 덮어쓰기·값 지우기
// - w2 최종 경로(I2·I5 — D-I15): 정션·`..`·짧은 이름이 실제 위치로 풀림, 도우미 자기 폴더·Program Files
// - w3 프로세스 실행 파일(I25 — PID 확인)·SDDL 다시 쓰기
// 시험 키는 사용자에게 KA(OW)를 남기는 SD만 쓰고 끝에 지운다(NET-3f c13처럼 지우지 못하는 키를 남기지 않음). 링크·하위 키는 휘발성
// (뿌리는 휘발성이 아님 — 휘발성 키 아래에는 도우미가 만드는 보통 키를 만들 수 없음).
use std::process::Command;
use sumun::core::svc_install::ParamsState;
use sumun::core::svc_plan::service_sddl;
use sumun::core::svc_setup_win::{final_path, own_dir, pid_exe, program_files_dir, sddl_form, ParamsKey};
use windows_sys::Win32::System::Registry::{RegCloseKey, RegCreateKeyExW, RegDeleteKeyW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_ALL_ACCESS};

const REG_OPTION_VOLATILE: u32 = 1;
const REG_OPTION_CREATE_LINK: u32 = 2;
const REG_OPTION_OPEN_LINK: u32 = 8;
const KEY_CREATE_LINK: u32 = 0x20;
const DELETE: u32 = 0x1_0000;
const REG_SZ: u32 = 1;
const REG_LINK: u32 = 6;
const REG_MULTI_SZ: u32 = 7;

#[link(name = "ntdll")]
extern "system" {
    fn NtDeleteKey(h: HKEY) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn create(path: &str, options: u32, access: u32) -> HKEY {
    let mut h: HKEY = std::ptr::null_mut();
    let mut disp = 0u32;
    let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, std::ptr::null(), options, access, std::ptr::null(), &mut h, &mut disp) };
    assert_eq!(r, 0, "시험 키 만들기 {path}");
    h
}

fn set(h: HKEY, name: &str, ty: u32, data: &[u8]) {
    let r = unsafe { RegSetValueExW(h, wide(name).as_ptr(), 0, ty, data.as_ptr(), data.len() as u32) };
    assert_eq!(r, 0, "값 쓰기 {name}");
}

fn utf16z(s: &str) -> Vec<u8> {
    s.encode_utf16().chain(Some(0)).flat_map(|u| u.to_le_bytes()).collect()
}

struct Cleanup(Vec<(String, bool)>);
impl Drop for Cleanup {
    fn drop(&mut self) {
        for (p, link) in self.0.iter().rev() {
            unsafe {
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

fn base() -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos();
    format!(r"Software\sumun-net5c-{}-{n:08x}", std::process::id())
}

#[test]
fn w1_i13_params_key_is_created_with_its_sd_and_its_state_is_read_without_following_links() {
    let root = base();
    let p = format!(r"{root}\Parameters");
    let mut c = Cleanup(vec![]);
    let h = create(&root, 0, KEY_ALL_ACCESS);
    unsafe { RegCloseKey(h) };
    c.0.push((root.clone(), false));

    let k = ParamsKey::new(HKEY_CURRENT_USER as usize, &p);
    assert_eq!(k.state(), Ok(ParamsState::default()), "없는 키 → exists false");
    k.create("D:P(A;;KA;;;OW)").expect("SD를 주며 만들기");
    c.0.push((p.clone(), false));
    let sd = k.sddl().expect("SD 읽기");
    assert!(sd.contains("D:P") && sd.contains("(A;;KA;;;OW)"), "만든 키의 SD = 준 것(상속 끊김): {sd}");
    assert!(k.create("D:P(A;;KA;;;OW)").is_err(), "이미 있으면 만들기 실패(조용히 열지 않음 — 상속 ACL 창 없음)");
    let st = k.state().expect("상태");
    assert!(st.exists && !st.link && st.subkeys == 0 && st.values.is_empty(), "긍정 전제: 보통 빈 키 — {st:?}");

    let h = create(&p, 0, KEY_ALL_ACCESS);
    let ls = utf16z("sumun-collector-12-deadbeef").into_iter().chain([0, 0]).collect::<Vec<u8>>();
    set(h, "LastSessions", REG_MULTI_SZ, &ls);
    set(h, "Other", REG_SZ, &utf16z("x"));
    unsafe { RegCloseKey(h) };
    let st = k.state().expect("상태");
    let mut got: Vec<(String, u32, Vec<u8>)> = st.values.clone();
    got.sort();
    assert_eq!(got, vec![("LastSessions".to_string(), REG_MULTI_SZ, ls.clone()), ("Other".to_string(), REG_SZ, utf16z("x"))], "값 이름·형·바이트 그대로");
    k.delete_value("Other").expect("값 지우기");
    assert_eq!(k.state().unwrap().values.len(), 1, "Other만 지워짐");

    k.set_sd("D:P(A;;KA;;;OW)(A;;KR;;;BU)").expect("SD 덮어쓰기");
    assert!(k.sddl().unwrap().contains("(A;;KR;;;BU)"), "덮어쓴 SD");

    let sub = format!(r"{p}\sub");
    let h = create(&sub, REG_OPTION_VOLATILE, KEY_ALL_ACCESS);
    unsafe { RegCloseKey(h) };
    c.0.push((sub, false));
    assert_eq!(k.state().unwrap().subkeys, 1, "하위 키 셈");

    let lp = format!(r"{root}\Link");
    let h = create(&lp, REG_OPTION_VOLATILE | REG_OPTION_CREATE_LINK, KEY_ALL_ACCESS | KEY_CREATE_LINK);
    let target: Vec<u8> = r"\Registry\Machine\SOFTWARE".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    set(h, "SymbolicLinkValue", REG_LINK, &target);
    unsafe { RegCloseKey(h) };
    c.0.push((lp.clone(), true));
    let st = ParamsKey::new(HKEY_CURRENT_USER as usize, &lp).state().expect("링크 키 상태");
    assert!(st.exists && st.link, "링크 키는 따라가지 않고 링크로 봄: {st:?}");
}

#[test]
fn w2_i2_i5_final_path_resolves_junctions_dotdot_and_short_names() {
    let t = std::env::temp_dir().join(format!("sumun-net5c-{}", std::process::id()));
    let a = t.join("real");
    let j = t.join("junc");
    std::fs::create_dir_all(&a).unwrap();
    let mk = Command::new("cmd.exe").args(["/c", "mklink", "/J"]).arg(&j).arg(&a).output().expect("mklink");
    let r = (|| {
        assert!(mk.status.success(), "전제: 정션 만들기");
        let fa = final_path(a.to_str().unwrap()).expect("대상 최종 경로");
        let fj = final_path(j.to_str().unwrap()).expect("정션 최종 경로");
        assert!(fa.eq_ignore_ascii_case(&fj), "정션은 대상으로 풀림: {fj} / {fa}");
        assert!(!fj.to_lowercase().ends_with("junc"), "정션 이름이 남지 않음");
        assert!(!fa.starts_with(r"\\?\"), "앞머리 \\\\?\\ 뗌: {fa}");
        let w = final_path(r"C:\Windows\..\Windows\System32").expect("..");
        assert!(w.eq_ignore_ascii_case(r"C:\Windows\System32"), "..이 풀림: {w}");
        assert!(std::path::Path::new(r"C:\PROGRA~1").exists(), "전제: 이 PC에 짧은 이름 있음(net5-cases P11)");
        let s = final_path(r"C:\PROGRA~1").expect("짧은 이름");
        assert!(s.eq_ignore_ascii_case(r"C:\Program Files"), "짧은 이름이 긴 이름으로: {s}");
        assert!(final_path(&t.join("none").to_string_lossy()).is_err(), "없는 경로 → 오류");
        let me = own_dir().expect("자기 폴더");
        let exe_dir = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
        assert!(me.eq_ignore_ascii_case(&final_path(exe_dir.to_str().unwrap()).unwrap()), "자기 폴더 = 실행 파일 폴더 최종 경로: {me}");
        let pf = program_files_dir().expect("Program Files");
        let env_pf = std::env::var("ProgramW6432").expect("전제: ProgramW6432(비교용 다른 출처)");
        assert!(pf.eq_ignore_ascii_case(&env_pf), "레지스트리 ProgramFilesDir = {pf}, 환경 {env_pf}");
    })();
    let _ = std::fs::remove_dir(&j);
    let _ = std::fs::remove_dir_all(&t);
    r
}

#[test]
fn w3_i25_pid_exe_and_sddl_form() {
    let me = pid_exe(std::process::id()).expect("자기 PID 실행 파일");
    let exe = std::env::current_exe().unwrap();
    assert!(me.eq_ignore_ascii_case(exe.to_str().unwrap()), "PID 실행 파일 = 자기: {me}");
    assert!(pid_exe(0xFFFF_FFF0).is_err(), "없는 PID → 오류");
    assert_eq!(sddl_form("D:(A;;KA;;;BA)").as_deref(), Ok("D:(A;;KA;;;BA)"));
    let s = sddl_form(&service_sddl()).expect("서비스 SD 다시 쓰기");
    assert!(s.starts_with("D:") && s.contains("S-1-5-80-4165368911"), "서비스 SID 그대로: {s}");
    assert!(sddl_form("not an sddl").is_err(), "잘못된 글자 → 오류");
}
