// [PKG-1] 웹뷰 위험 설정 판정 — 새 동작(docs/ai/pkg-cases.md K1~K7, W1·W8, D4)
// 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다(실행기의 실패 유형 판정).
use std::collections::HashMap;
use sumun::core::webview_env::{assess, remote_debugging};

#[test]
fn remote_debugging_accepts_single_dash_slash_and_quoted_switches() {
    for v in [
        "-remote-debugging-port=1",
        "/remote-debugging-port=1",
        "\"--remote-debugging-port=1\"",
        "'--remote-debugging-port=1'",
        "\"--remote-debugging-pipe\"",
        "-Remote-Debugging-Port=1",
        "-remote-debugging-pipe",
        "/REMOTE-DEBUGGING-PIPE",
        "--foo\t/remote-debugging-port=2",
    ] {
        assert_eq!(remote_debugging(v), true, "원격 디버깅으로 봐야 함(Chromium 스위치 접두사 --·-·/, 따옴표): {v:?}");
    }
}

// env·policy 흉내: 이름 → 값, (키, 값 이름) → 값
fn run(env: &[(&str, &str)], policy: &[(&str, &str, &str)]) -> sumun::core::webview_env::Assessment {
    let e: HashMap<String, String> = env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    let p: HashMap<(String, String), String> = policy.iter().map(|(k, n, v)| ((k.to_string(), n.to_string()), v.to_string())).collect();
    assess(&|k| e.get(k).cloned(), &|k, n| p.get(&(k.to_string(), n.to_string())).cloned())
}

#[test]
fn assess_refuses_remote_debugging_script_debugger_and_runtime_folder_from_env_and_policy() {
    let refuse: Vec<(&str, Vec<(&str, &str)>, Vec<(&str, &str, &str)>)> = vec![
        ("환경 변수 한 줄표(K1)", vec![("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "-remote-debugging-port=9222")], vec![]),
        ("스크립트 디버거 파이프(K7)", vec![("WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "x")], vec![]),
        ("스크립트 디버거 기다림(K7)", vec![("WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER", "true")], vec![]),
        ("런타임 폴더 환경 변수(K6)", vec![("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "C:\\evil\\fixed")], vec![]),
        ("정책 인자 sumun.exe(K5)", vec![], vec![("AdditionalBrowserArguments", "sumun.exe", "--remote-debugging-port=9222")]),
        ("정책 인자 *(K5)", vec![], vec![("AdditionalBrowserArguments", "*", "/remote-debugging-pipe")]),
        ("정책 런타임 폴더(K6)", vec![], vec![("BrowserExecutableFolder", "sumun.exe", "C:\\evil\\fixed")]),
    ];
    for (name, env, policy) in refuse {
        assert_eq!(run(&env, &policy).refuse(), true, "릴리스 거부여야 함: {name}");
    }
    // 같은 판정이 무해한 설정은 거부하지 않는다(W8 아무것도 없음, W1 평범한 인자, 다른 exe 이름의 정책)
    assert_eq!(run(&[], &[]).refuse(), false, "아무 설정 없음(W8)");
    assert_eq!(run(&[("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--enable-logging")], &[]).refuse(), false, "평범한 인자(W1)");
    assert_eq!(run(&[], &[("AdditionalBrowserArguments", "other.exe", "--remote-debugging-port=1")]).refuse(), false, "다른 프로그램 이름의 정책");
    assert_eq!(run(&[("WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "")], &[]).refuse(), false, "빈 값은 없음으로");
}
