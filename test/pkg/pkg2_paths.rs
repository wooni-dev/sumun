// [PKG-2] 데이터 경로 하나로 — 새 동작(docs/ai/pkg-cases.md F5·F6·K8·K36, D5)
// 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다(실행기의 실패 유형 판정).
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::PathBuf;
use sumun::core::allow::sumun_dir;
use sumun::core::webview_env::{assess, data_dir};

#[test]
fn settings_and_webview_folders_share_one_base_under_sumun() {
    let base = OsString::from("C:\\Users\\u\\AppData\\Local");
    assert_eq!(sumun_dir(Some(&base)), Some(PathBuf::from("C:\\Users\\u\\AppData\\Local\\sumun")), "설정 폴더 = <기준>\\sumun");
    assert_eq!(data_dir(Some(&base)), Some(PathBuf::from("C:\\Users\\u\\AppData\\Local\\sumun\\webview")), "웹뷰 폴더 = <기준>\\sumun\\webview(F5)");
    // 기준이 이상하면(M8) 둘 다 없음 — 한쪽만 다른 곳으로 가지 않는다(K36)
    for bad in ["", "relative\\x", "\\\\server\\share", "\\\\?\\C:\\x"] {
        let b = OsString::from(bad);
        assert_eq!(sumun_dir(Some(&b)), None, "설정 폴더 없음: {bad:?}");
        assert_eq!(data_dir(Some(&b)), None, "웹뷰 폴더 없음: {bad:?}");
    }
    assert_eq!(data_dir(None), None, "LOCALAPPDATA 없음");
}

fn run(env: &[(&str, &str)], policy: &[(&str, &str, &str)]) -> sumun::core::webview_env::Assessment {
    let e: HashMap<String, String> = env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    let p: HashMap<(String, String), String> = policy.iter().map(|(k, n, v)| ((k.to_string(), n.to_string()), v.to_string())).collect();
    assess(&|k| e.get(k).cloned(), &|k, n| p.get(&(k.to_string(), n.to_string())).cloned())
}

#[test]
fn separately_chosen_webview_folder_is_a_warning_not_a_refusal() {
    let env = run(&[("WEBVIEW2_USER_DATA_FOLDER", "C:\\Users\\Public\\x")], &[]);
    assert_eq!(env.data_folder, true, "환경 변수로 웹뷰 폴더 지정 → 경고(K8)");
    assert_eq!(env.refuse(), false, "경고만 — 시작 거부 아님(D4)");
    let pol = run(&[], &[("UserDataFolder", "sumun.exe", "\\\\server\\share")]);
    assert_eq!(pol.data_folder, true, "정책 UserDataFolder → 경고(K8)");
    assert_eq!(pol.refuse(), false, "정책도 경고만");
    assert_eq!(run(&[], &[]).data_folder, false, "지정 없음 → 경고 없음");
}
