//! [NET-5] 서비스 등록 계획(OS를 부르지 않는다 — 실제 등록은 NET-5c의 등록 도우미).
//! 사례 docs/ai/net5-cases.md I6·I7·I8·I10·I11·I12·I19·I26·I33. 결정 D-I1~D-I4·D-I8·D-I10·D-I11(추천대로 — NET-5 계획).
//! - 등록 값은 수집기가 시작할 때 스스로 확인하는 값(`service`·`key_acl`)과 같은 글자로 둔다 — 설치기 기대와 수집기 판정이 맞물리게.
//! - 서비스 SD(D-I2 (가)): SY·BA 밖에는 상태 조회(LC)와 SD 읽기(RC)만. 대화형 사용자(앱)는 상태 조회, 서비스 자신은 자기 SD 읽기(NET-5b).
//! - Parameters SD(D-I11 (가)): 주인 BA, 상속 끊음, CREATOR OWNER 없음. 서비스 SID는 값 읽기·쓰기만, BU는 읽기(D-R4 (가)).
use crate::core::service::{ALLOWED_PRIVILEGES, SERVICE_SID};
use crate::core::trace_record::parse_value;

/// 설치 폴더의 수집기 실행 파일 이름
pub const EXE_NAME: &str = "sumun-collector.exe";
/// SERVICE_WIN32_OWN_PROCESS(대화형 0x100 없음)
pub const SERVICE_TYPE: u32 = 0x10;
/// SERVICE_AUTO_START(D-I4 (가))
pub const START_TYPE: u32 = 2;
/// SERVICE_ERROR_NORMAL
pub const ERROR_CONTROL: u32 = 1;
pub const ACCOUNT: &str = r"NT AUTHORITY\LocalService";
/// SERVICE_SID_TYPE_UNRESTRICTED
pub const SID_TYPE: u32 = 1;
/// 필요한 특권 목록 — 수집기 자기 확인(D-C10)과 같은 목록
pub const REQUIRED_PRIVILEGES: &[&str] = ALLOWED_PRIVILEGES;
/// 실패 횟수를 다시 세는 간격(초)
pub const FAILURE_RESET_SECS: u32 = 86_400;
/// 실패 때 다시 시작까지 기다림(ms) — 마지막을 되풀이(D-I3 (나)). 명령·재부팅 동작 없음
pub const FAILURE_DELAYS_MS: &[u32] = &[5_000, 60_000, 300_000];
/// FAILURE_ACTIONS_ON_NONCRASH_FAILURES — 확인 실패(STOPPED + 1066)는 다시 시작하지 않음(C26)
pub const FAILURE_NONCRASH: bool = false;
/// WER 제외 목록(64비트 보기 — WOW6432Node 아님, I11·D-I8)
pub const WER_KEY: &str = r"SOFTWARE\Microsoft\Windows\Windows Error Reporting\ExcludedApplications";
pub const WER_VALUE: &str = EXE_NAME;

/// 등록 도우미가 받는 동사(D-I1 (다))
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verb {
    Install,
    Uninstall,
    /// [NET-5c] 업데이트 때 파일을 바꾸기 전 멈춤(D-I14)
    Stop,
}

/// [NET-5c] 도우미 종료 코드(D-I16)
pub const EXIT_OK: i32 = 0;
pub const EXIT_FAIL: i32 = 1;
pub const EXIT_ARGS: i32 = 2;
pub const EXIT_PLACE: i32 = 3;
pub const EXIT_REBOOT: i32 = 3010;
/// [NET-5c] 멈춤 기다림(D-I7 (가) 15초), 강제 종료 뒤 기다림, 상태 다시 묻는 간격
pub const STOP_WAIT_MS: u32 = 15_000;
pub const KILL_WAIT_MS: u32 = 5_000;
pub const POLL_MS: u32 = 250;
/// [NET-5c] 기본 폴더 = Program Files + 이 이름(D-I5·D-I15)
pub const DIR_NAME: &str = "sumun";

/// [NET-5c] 도우미 자기 폴더(최종 경로)가 기본 폴더(최종 경로)인가 — D-I15
/// 둘 다 `X:\…` 드라이브 경로(`\\?\` 앞머리는 뗌, `\\?\UNC\`·`.`·`..`·빈 조각은 거부)이고, 자기 폴더 = Program Files + `\sumun`(대소문자 무시).
/// 짧은 이름·정션·`..`는 호출하는 쪽이 최종 경로로 풀어 넘긴다(svc_setup_win::final_path) — 여기서는 글자만 본다
pub fn location_ok(own_dir: &str, program_files: &str) -> bool {
    fn plain(p: &str) -> Option<&str> {
        let p = p.strip_prefix(r"\\?\").unwrap_or(p);
        let p = p.strip_suffix('\\').unwrap_or(p);
        image_path(p).ok().map(|_| p)
    }
    match (plain(own_dir), plain(program_files)) {
        (Some(own), Some(pf)) => own.to_lowercase() == format!("{pf}\\{DIR_NAME}").to_lowercase(),
        _ => false,
    }
}

/// 설치 폴더 → 서비스 ImagePath(따옴표로 감싼 실행 파일 경로, 인자 없음 — I6).
/// 절대 드라이브 경로(`X:\…`)만. 따옴표·제어 문자·`/`·UNC·장치 경로·빈 조각·`.`·`..` 조각은 거부. 끝 `\` 하나는 뗀다
pub fn image_path(dir: &str) -> Result<String, &'static str> {
    let d = dir.strip_suffix('\\').unwrap_or(dir);
    let b = d.as_bytes();
    if b.len() < 3 || !b[0].is_ascii_alphabetic() || b[1] != b':' || b[2] != b'\\' {
        return Err("절대 드라이브 경로가 아님");
    }
    if d.chars().any(|c| c == '"' || c == '/' || c.is_control()) {
        return Err("쓸 수 없는 글자");
    }
    if d[3..].split('\\').any(|p| p.is_empty() || p == "." || p == "..") {
        return Err("빈·점 조각");
    }
    Ok(format!("\"{d}\\{EXE_NAME}\""))
}

/// 서비스 개체 보안 설명자(DACL만 — D-I2 (가))
pub fn service_sddl() -> String {
    format!("D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;{SERVICE_SID})")
}

/// `Services\sumun-collector\Parameters` 키를 만들 때 줄 보안 설명자(D-I11 (가)).
/// 서비스 SID: KEY_QUERY_VALUE·KEY_SET_VALUE·KEY_ENUMERATE_SUB_KEYS·KEY_NOTIFY·READ_CONTROL(= key_acl READ | SET_VALUE)
pub fn parameters_sddl() -> String {
    format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;{SERVICE_SID})")
}

/// 제거 때 멈출 ETW 세션 이름(I26·D-I10 (가)): `LastSessions` 값을 수집기와 같은 규칙(릴리스 이름)으로 거른 것.
/// 값 전체를 믿지 못하면(형·크기·개수·글자) 아무것도 멈추지 않는다
pub fn stop_names(ty: u32, bytes: &[u8]) -> Vec<String> {
    parse_value(ty, bytes, false).unwrap_or_default()
}

/// 등록 도우미 인자: 프로그램 이름 + 동사 하나(대소문자 그대로). 경로·SD 같은 값은 인자로 받지 않는다(I19). [NET-5c] `stop` 더함(D-I14)
pub fn parse_verb(argv: &[String]) -> Result<Verb, ()> {
    match argv {
        [_, v] if v == "install" => Ok(Verb::Install),
        [_, v] if v == "uninstall" => Ok(Verb::Uninstall),
        [_, v] if v == "stop" => Ok(Verb::Stop),
        _ => Err(()),
    }
}
