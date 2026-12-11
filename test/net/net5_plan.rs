// [NET-5] 등록 계획(순수 함수 — OS 안 부름): 설치기·등록 도우미(NET-5c)가 쓸 값 전체.
// 사례 docs/ai/net5-cases.md I6·I7·I8·I10·I11·I12·I19·I26·I33. 결정 D-I1~D-I4·D-I8·D-I10·D-I11(추천대로 — NET-5 계획).
// "없다" 단언 앞에 긍정 전제(O30). 실제 등록·sc.exe 확인은 NET-5d(관리자 실측).
use sumun::core::key_acl::{judge_sddl, Kind};
use sumun::core::service::{ALLOWED_PRIVILEGES, SERVICE_SID};
use sumun::core::svc_plan::{
    image_path, parameters_sddl, parse_verb, service_sddl, stop_names, Verb, ACCOUNT, ERROR_CONTROL, EXE_NAME, FAILURE_DELAYS_MS, FAILURE_NONCRASH,
    FAILURE_RESET_SECS, REQUIRED_PRIVILEGES, SERVICE_TYPE, SID_TYPE, START_TYPE, WER_KEY, WER_VALUE,
};
use sumun::core::trace_record::{encode_value, REG_MULTI_SZ};

const REG_SZ: u32 = 1;

fn args(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

// 서비스 SD 글자의 (권한 글자, 주체) 목록. "D:" 뒤 허용 ACE만 — 다른 꼴이면 None
fn service_aces(sddl: &str) -> Option<Vec<(String, String)>> {
    let body = sddl.strip_prefix("D:")?;
    let mut out = Vec::new();
    let mut rest = body;
    while !rest.is_empty() {
        let inner = rest.strip_prefix('(')?;
        let end = inner.find(')')?;
        let f: Vec<&str> = inner[..end].split(';').collect();
        if f.len() != 6 || f[0] != "A" || !f[1].is_empty() || !f[3].is_empty() || !f[4].is_empty() {
            return None;
        }
        out.push((f[2].to_string(), f[5].to_string()));
        rest = &inner[end + 1..];
    }
    Some(out)
}

fn rights(s: &str) -> Vec<String> {
    s.as_bytes().chunks(2).map(|c| String::from_utf8_lossy(c).into_owned()).collect()
}

#[test]
fn p1_i6_image_path_is_quoted_exe_with_no_arguments() {
    let p = image_path(r"C:\Program Files\sumun").expect("기본 폴더는 받음(긍정 전제)");
    assert_eq!(p, r#""C:\Program Files\sumun\sumun-collector.exe""#);
    assert_eq!(EXE_NAME, "sumun-collector.exe");
    assert_eq!(p.matches('"').count(), 2, "따옴표 둘 — 앞과 끝");
    assert!(p.starts_with('"') && p.ends_with('"'), "따옴표 밖 글자 0(인자 0)");
    assert_eq!(image_path(r"C:\Program Files\sumun\").as_deref(), Ok(p.as_str()), "끝 \\ 하나는 뗌");
    for bad in [
        "",
        "sumun",
        r"Program Files\sumun",
        r"\Program Files\sumun",
        r"C:sumun",
        r#"C:\a"b"#,
        "C:\\a\u{0}b",
        "C:\\a\nb",
        r"\\srv\share\sumun",
        r"\\?\C:\Program Files\sumun",
        r"\\.\C:\sumun",
        r"C:\Program Files\..\Users\Public\sumun",
        r"C:\Program Files\.\sumun",
        r"C:\Program Files\\sumun",
        r"C:\Program Files\sumun\\",
        "C:/Program Files/sumun",
    ] {
        assert!(image_path(bad).is_err(), "거부해야 함: {bad:?} → {:?}", image_path(bad));
    }
}

#[test]
fn p2_i7_registration_values_match_what_the_collector_checks() {
    assert_eq!(SERVICE_TYPE, 0x10, "WIN32_OWN_PROCESS, 대화형 0x100 없음");
    assert_eq!(START_TYPE, 2, "자동(D-I4 (가))");
    assert_eq!(ERROR_CONTROL, 1, "NORMAL");
    assert_eq!(ACCOUNT, r"NT AUTHORITY\LocalService");
    assert_eq!(SID_TYPE, 1, "UNRESTRICTED");
    assert_eq!(REQUIRED_PRIVILEGES, &["SeChangeNotifyPrivilege"]);
    assert_eq!(REQUIRED_PRIVILEGES, ALLOWED_PRIVILEGES, "수집기 자기 확인(D-C10)과 같은 목록");
}

#[test]
fn p3_i8_i33_service_sd_gives_others_only_status_and_read_control() {
    let sd = service_sddl();
    assert_eq!(
        sd,
        format!("D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;{SERVICE_SID})"),
        "D-I2 (가)"
    );
    let aces = service_aces(&sd).expect("허용 ACE만, 상속·객체 칸 없음");
    let mut iu_lc = false;
    let mut svc_rc = false;
    for (r, who) in &aces {
        assert!(!r.starts_with("0x") && !r.starts_with("0X"), "16진 권한 0: {r}");
        if who == "SY" || who == "BA" {
            continue;
        }
        for x in rights(r) {
            assert!(x == "LC" || x == "RC", "SY·BA 밖 {who}에 {x}");
        }
        iu_lc |= who == "IU" && rights(r).iter().any(|x| x == "LC");
        svc_rc |= who == SERVICE_SID && rights(r).iter().any(|x| x == "RC");
    }
    assert!(iu_lc, "긍정 전제: 대화형 사용자(앱)는 상태 조회 LC(A5)");
    assert!(svc_rc, "긍정 전제: 서비스 자신은 자기 SD 읽기 RC(I33 — NET-5b)");
    for who in ["AU", "BU", "WD", "SU", "LS"] {
        assert!(aces.iter().all(|(_, w)| w != who), "{who} ACE 0");
    }
}

#[test]
fn p4_i10_failure_actions_restart_with_growing_delay_and_never_on_clean_exit() {
    assert_eq!(FAILURE_DELAYS_MS, &[5_000, 60_000, 300_000], "D-I3 (나) — 마지막이 되풀이");
    assert_eq!(FAILURE_RESET_SECS, 86_400, "하루에 다시 셈");
    assert!(!FAILURE_NONCRASH, "확인 실패(STOPPED + 1066)는 다시 시작 안 함(C26)");
}

#[test]
fn p5_i11_wer_exclusion_is_the_64bit_view_value_for_the_collector() {
    assert_eq!(WER_KEY, r"SOFTWARE\Microsoft\Windows\Windows Error Reporting\ExcludedApplications");
    assert!(!WER_KEY.to_ascii_lowercase().contains("wow6432node"));
    assert_eq!(WER_VALUE, EXE_NAME);
}

#[test]
fn p6_i12_parameters_sd_passes_the_collectors_own_key_check() {
    let sd = parameters_sddl();
    assert_eq!(sd, format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;{SERVICE_SID})"));
    assert_eq!(judge_sddl(Kind::Parameters, &sd), Ok(()), "수집기 판정(key_acl)과 같은 글자로 맞물림");
    assert!(sd.contains("D:P"), "상속 끊김");
    assert!(!sd.contains(";CO)") && !sd.contains("IO;"), "CREATOR OWNER·상속 전용 0");
}

#[test]
fn p7_i26_uninstall_stops_only_names_the_collector_would_have_made() {
    let one = encode_value(&args(&["sumun-collector-12-deadbeef"]));
    assert_eq!(stop_names(REG_MULTI_SZ, &one), args(&["sumun-collector-12-deadbeef"]), "긍정 전제: 올바른 이름 1번");
    for bad in [
        "EventLog-System",
        "sumun-collector-0-deadbeef",
        "sumun-collector-12-DEADBEEF",
        "sumun-collector-12-deadbeef\" & calc & \"",
        "sumun-collector-dbg-12-deadbeef",
        "DiagLog",
    ] {
        assert!(stop_names(REG_MULTI_SZ, &encode_value(&args(&[bad]))).is_empty(), "멈춤 0: {bad:?}");
    }
    let seventeen: Vec<String> = (1..=17).map(|i| format!("sumun-collector-{i}-deadbeef")).collect();
    assert!(stop_names(REG_MULTI_SZ, &encode_value(&seventeen)).is_empty(), "17개 — 값 전체를 믿지 않음");
    let sixteen: Vec<String> = (1..=16).map(|i| format!("sumun-collector-{i}-deadbeef")).collect();
    assert_eq!(stop_names(REG_MULTI_SZ, &encode_value(&sixteen)).len(), 16, "긍정 전제: 16개는 받음");
    assert!(stop_names(REG_SZ, &one).is_empty(), "REG_SZ");
    assert!(stop_names(REG_MULTI_SZ, &vec![b'a'; 5000]).is_empty(), "5,000바이트");
    let mut lone: Vec<u8> = Vec::new();
    for u in "sumun-collector-12-dead".encode_utf16().chain([0xD800u16]).chain("eef".encode_utf16()).chain([0, 0]) {
        lone.extend_from_slice(&u.to_le_bytes());
    }
    assert!(stop_names(REG_MULTI_SZ, &lone).is_empty(), "짝 없는 서로게이트");
}

#[test]
fn p8_i19_helper_takes_exactly_one_known_verb() {
    assert_eq!(parse_verb(&args(&["sumun-setup.exe", "install"])), Ok(Verb::Install), "긍정 전제");
    assert_eq!(parse_verb(&args(&["sumun-setup.exe", "uninstall"])), Ok(Verb::Uninstall), "긍정 전제");
    for bad in [
        &["sumun-setup.exe"][..],
        &[][..],
        &["sumun-setup.exe", "Install"][..],
        &["sumun-setup.exe", "/install"][..],
        &["sumun-setup.exe", "--install"][..],
        &["sumun-setup.exe", "install", "C:\\x"][..],
        &["sumun-setup.exe", "install", "install"][..],
        &["sumun-setup.exe", "update"][..],
        &["sumun-setup.exe", "install "][..],
        &["sumun-setup.exe", ""][..],
    ] {
        assert!(parse_verb(&args(bad)).is_err(), "거부: {bad:?}");
    }
}
