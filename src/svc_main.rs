// [NET-5c] sumun-svc: 수집기 서비스 등록 도우미(설치기가 설치·업데이트·제거 때만 관리자로 부른다 — net5-cases D-I1 (다)·D-I14~D-I16).
// - 인자: 동사 하나(install·uninstall·stop). 경로·값은 인자로 받지 않는다(I19). 아니면 종료 코드 2.
// - 자리: 이 실행 파일의 최종 경로 폴더가 HKLM ProgramFilesDir(최종 경로) + `\sumun`일 때만(D-I15). 아니면 SCM을 열기 전에 3.
//   환경 변수·HKCU·현재 폴더를 보지 않는다(I16). 자기를 다른 곳으로 복사해 돌지 않는다(I17). 셸·자식 프로세스 없음.
// - 결과는 종료 코드로만(0 성공, 3010 다시 시작 필요, 실패는 동사·단계·Win32 번호를 담은 값 — 이번 설치가 만든 것은 되돌림).
//   [NET-5j] 실패 코드 꼴·표는 svc_install::fail_code·STEPS(D-G4 (가)·D-K1). print 계열 매크로·파일·로그 없음(G12·G22).
use sumun::core::svc_plan::{location_ok, parse_verb, Verb, EXIT_ARGS, EXIT_FAIL, EXIT_PLACE};

fn main() {
    std::panic::set_hook(Box::new(|_| std::process::abort()));
    std::process::exit(run());
}

fn run() -> i32 {
    let mut argv: Vec<String> = Vec::new();
    for a in std::env::args_os() {
        match a.into_string() {
            Ok(s) => argv.push(s),
            Err(_) => return EXIT_ARGS,
        }
    }
    let Ok(verb) = parse_verb(&argv) else { return EXIT_ARGS };
    setup(verb)
}

#[cfg(windows)]
fn setup(verb: Verb) -> i32 {
    use sumun::core::svc_install::{install, stop, uninstall, verb_exit_code, Fail};
    use sumun::core::svc_setup_win::{own_dir, program_files_dir, WinSetup};
    let (Ok(dir), Ok(pf)) = (own_dir(), program_files_dir()) else { return EXIT_PLACE };
    if !location_ok(&dir, &pf) {
        return EXIT_PLACE;
    }
    let r = match WinSetup::open() {
        // 관리자 아님(5) 등 — SCM 열기도 같은 표의 단계로(D-K4)
        Err(e) => Err(Fail("SCM 열기", e)),
        Ok(mut os) => match verb {
            Verb::Install => install(&mut os, &dir),
            Verb::Uninstall => uninstall(&mut os, &dir),
            Verb::Stop => stop(&mut os, &dir),
        },
    };
    verb_exit_code(verb, &r)
}

#[cfg(not(windows))]
fn setup(_verb: Verb) -> i32 {
    let _ = location_ok;
    EXIT_FAIL
}
