// [PKG-5] 읽을 수 없는 웹뷰 설정 값 — 새 동작(PKG 보고서 F1·F8, 결정 1)
// 짝 없는 UTF-16 서로게이트를 섞은 환경 변수는 유니코드로 읽히지 않는다. 웹뷰는 그 값을 그대로 쓰므로(F1 재현),
// sumun은 "없음"이 아니라 "읽을 수 없음 = 위험"으로 본다. 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다.
use std::collections::HashMap;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use sumun::core::webview_env::{assess, env_value, Assessment, UNREADABLE};

fn lone(rest: &str) -> OsString {
    let mut w: Vec<u16> = vec![0xD800];
    w.extend(rest.encode_utf16());
    OsString::from_wide(&w)
}

fn run(env: &[(&str, String)], policy: &[(&str, &str, String)]) -> Assessment {
    let e: HashMap<String, String> = env.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    let p: HashMap<(String, String), String> = policy.iter().map(|(k, n, v)| ((k.to_string(), n.to_string()), v.clone())).collect();
    assess(&|k| e.get(k).cloned(), &|k, n| p.get(&(k.to_string(), n.to_string())).cloned())
}

#[test]
fn env_value_marks_non_unicode_as_unreadable() {
    assert_eq!(env_value(Some(lone(" --remote-debugging-port=9222"))), Some(UNREADABLE.to_string()), "서로게이트 섞인 값 → 읽을 수 없음 표식(F1)");
    assert_eq!(env_value(Some(lone(" --enable-logging"))), Some(UNREADABLE.to_string()), "무해해 보여도 읽을 수 없으면 표식(검사할 수 없음)");
    assert_eq!(env_value(Some(OsString::from("--enable-logging"))), Some("--enable-logging".to_string()), "보통 값은 그대로");
    assert_eq!(env_value(None), None, "없음은 없음");
    assert_eq!(UNREADABLE.contains("remote-debugging"), false, "표식 글자 자체가 원격 디버깅 인자 모양은 아님(판정이 표식을 직접 봐야 함)");
}

#[test]
fn unreadable_browser_arguments_refuse_from_env_and_policy() {
    let env = run(&[("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", UNREADABLE.to_string())], &[]);
    assert_eq!(env.remote_debug, true, "환경 변수 인자를 읽을 수 없음 → 원격 디버깅으로 봄(F1)");
    assert_eq!(env.refuse(), true, "릴리스 거부");
    let pol = run(&[], &[("AdditionalBrowserArguments", "sumun.exe", format!("--enable-logging {UNREADABLE}"))]);
    assert_eq!(pol.remote_debug, true, "정책 값(여러 하이브를 이은 값) 안에 읽을 수 없는 값 → 원격 디버깅으로 봄(F8)");
    // W1: 읽을 수 있는 무해한 인자는 거부하지 않는다(긍정 전제의 반대쪽)
    let ok = run(&[("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--enable-logging".to_string())], &[]);
    assert_eq!(ok.refuse(), false, "무해한 인자는 거부 아님(W1)");
}

#[test]
fn unreadable_other_webview_settings_count_as_set() {
    assert_eq!(run(&[("WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", UNREADABLE.to_string())], &[]).script_debugger, true, "스크립트 디버거");
    assert_eq!(run(&[("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", UNREADABLE.to_string())], &[]).browser_folder, true, "런타임 폴더");
    assert_eq!(run(&[("WEBVIEW2_USER_DATA_FOLDER", UNREADABLE.to_string())], &[]).data_folder, true, "데이터 폴더(경고)");
    let none = run(&[], &[]);
    assert_eq!(none.refuse() || none.data_folder, false, "아무것도 없으면 정상(W8)");
    // 위의 "참"이 판정 경로를 실제로 탄 것인지: env_value를 거친 실제 값으로도 같아야 한다
    let real = env_value(Some(lone(" --remote-debugging-port=1"))).unwrap_or_default();
    assert_eq!(run(&[("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", real)], &[]).refuse(), true, "env_value → assess 이어서 거부(F1 모양 그대로)");
}
