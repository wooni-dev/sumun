// [NET-3] 수집기 인자(사례 docs/ai/net3-cases.md M16·M18·M19, net-cases N13·D8)
// 릴리스(debug=false)는 인자 0개만 받고 고정 이름. 디버그는 --pipe(sumun- 앞머리 이름)가 꼭 있고 --replay는 보통 파일만.
use std::path::PathBuf;
use sumun::core::collector::{parse_args, RELEASE_PIPE};

fn a(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

fn temp_file(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sumun-net3-args-{}-{tag}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let f = dir.join("events.jsonl");
    std::fs::write(&f, b"").unwrap();
    f
}

#[test]
fn a1_release_takes_no_arguments() {
    // 긍정 전제: 릴리스 인자 0개는 고정 이름·재생 없음
    let ok = parse_args(&[], false).expect("릴리스 인자 0개는 받음");
    assert_eq!(ok.pipe, RELEASE_PIPE);
    assert_eq!(ok.replay, None);
    let f = temp_file("a1");
    let fs = f.to_string_lossy().to_string();
    let bad: Vec<Vec<String>> = vec![
        a(&[r"--pipe=\\.\pipe\sumun-rel-test-1"]),
        a(&[&format!("--replay={fs}")]),
        a(&[r"--pipe=\\.\pipe\sumun-rel-test-1", &format!("--replay={fs}")]),
        a(&["--replay", &fs]),
        a(&[r"--PIPE=\\.\pipe\sumun-rel-test-1"]),
        a(&["--Replay=", &fs]),
        a(&["--verbose"]),
        a(&[""]),
    ];
    for b in bad {
        assert!(parse_args(&b, false).is_err(), "릴리스에서 거부: {b:?}");
    }
}

#[test]
fn a2_debug_accepts_test_pipe_and_replay_file() {
    let f = temp_file("a2");
    let fs = f.to_string_lossy().to_string();
    let ok = parse_args(&a(&[&format!("--replay={fs}"), r"--pipe=\\.\pipe\sumun-net-t-123-abc"]), true).expect("디버그 재생 인자");
    assert_eq!(ok.pipe, r"\\.\pipe\sumun-net-t-123-abc");
    assert_eq!(ok.replay.as_deref(), Some(f.as_path()));
    let only_pipe = parse_args(&a(&[r"--pipe=\\.\pipe\sumun-x"]), true).expect("디버그 --pipe만");
    assert_eq!(only_pipe.replay, None);
}

#[test]
fn a3_debug_rejects_bad_pipe_names() {
    let long = format!(r"--pipe=\\.\pipe\sumun-{}", "a".repeat(65));
    let bad: Vec<Vec<String>> = vec![
        vec![],
        a(&["--pipe="]),
        a(&[r"--pipe=C:\x\y"]),
        a(&[r"--pipe=\\server\pipe\sumun-x"]),
        a(&[r"--pipe=\\127.0.0.1\pipe\sumun-x"]),
        a(&["--pipe=x"]),
        a(&["--pipe=sumun-x"]),
        a(&[r"--pipe=\\.\pipe\other-x"]),
        a(&[r"--pipe=\\.\pipe\sumun-a\b"]),
        a(&[r"--pipe=\\.\pipe\sumun-a b"]),
        a(&[r"--pipe=\\.\pipe\sumun-"]),
        a(&[&format!("--pipe={RELEASE_PIPE}")]),
        a(&[&format!("--pipe={}", RELEASE_PIPE.to_uppercase())]),
        a(&[&long]),
        a(&[r"--pipe=\\.\pipe\sumun-a", r"--pipe=\\.\pipe\sumun-b"]),
        a(&[r"--pipe=\\.\pipe\sumun-a", "--other"]),
        a(&[r"--pipe", r"\\.\pipe\sumun-a"]),
    ];
    for b in bad {
        assert!(parse_args(&b, true).is_err(), "디버그에서 거부: {b:?}");
    }
}

#[test]
fn a4_debug_rejects_replay_paths_that_are_not_plain_local_files() {
    let f = temp_file("a4");
    let dir = f.parent().unwrap().to_string_lossy().to_string();
    let p = r"--pipe=\\.\pipe\sumun-a4";
    // 긍정 전제: 보통 파일은 받음
    assert!(parse_args(&a(&[p, &format!("--replay={}", f.to_string_lossy())]), true).is_ok(), "보통 파일");
    let bad = [
        r"\\192.0.2.1\share\f".to_string(),
        r"\\.\pipe\sumun-other".to_string(),
        r"\\?\C:\Windows\win.ini".to_string(),
        "CON".to_string(),
        "NUL".to_string(),
        "COM1".to_string(),
        dir.clone(),
        format!(r"{dir}\missing.jsonl"),
        "events.jsonl".to_string(),
        r"..\events.jsonl".to_string(),
        String::new(),
    ];
    for b in bad {
        assert!(parse_args(&a(&[p, &format!("--replay={b}")]), true).is_err(), "재생 경로 거부: {b:?}");
    }
    assert!(
        parse_args(&a(&[p, &format!("--replay={}", f.to_string_lossy()), &format!("--replay={}", f.to_string_lossy())]), true).is_err(),
        "--replay 두 번 거부"
    );
}
