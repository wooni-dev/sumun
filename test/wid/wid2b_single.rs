// [WID-2b] 한 번만 실행의 판정(wid2b-cases WP3·WP4·WP7·WP13·WP15, 결정 WR1·WR2 (가)) — 새 동작
// - signal_name: 포트마다 하나(WR2), 세션 이름 공간 Local\(Global\ 아님 — WP13), 포트 숫자 말고 다른 글자 없음.
// - first_pid: 127.0.0.1:P·[::1]:P의 주인이 같은 PID이고 그 PID가 sumun일 때만 "첫 번째"(WR1 — 이름이 아니라 포트 주인으로 판정, WP4·WP15).
// - same_exe: 실행 파일 경로 비교 — 대소문자·\\?\ 앞머리·/ 와 \ 차이는 같게, 다른 파일·다른 폴더는 다르게.
// 표 하나에 참·거짓을 섞어 상수 stub이 어느 쪽으로도 통과하지 않게 한다.
use sumun::core::single::{first_pid, same_exe, signal_name};

#[test]
fn signal_name_is_per_port_and_session_local() {
    assert_eq!(signal_name(8080), r"Local\sumun-show-8080");
    assert_eq!(signal_name(1), r"Local\sumun-show-1");
    assert_eq!(signal_name(65535), r"Local\sumun-show-65535");
    assert_ne!(signal_name(8080), signal_name(9090), "포트마다 다른 이름(WR2)");
    assert!(!signal_name(8080).to_ascii_lowercase().starts_with("global"), "Global\\ 아님(WP13)");
}

#[test]
fn first_is_the_same_sumun_pid_on_both_addresses() {
    let sumun = |pid: u32| pid == 100 || pid == 200;
    let table: &[(Option<u32>, Option<u32>, Option<u32>)] = &[
        (Some(100), Some(100), Some(100)),
        (Some(200), Some(200), Some(200)),
        // 두 주소의 주인이 다름(남이 한쪽을 가로챔 — WP4 변형)
        (Some(100), Some(200), None),
        (Some(100), Some(300), None),
        (Some(300), Some(100), None),
        // 한쪽 주인이 없음(127.0.0.1만 남이 잡음 등)
        (Some(100), None, None),
        (None, Some(100), None),
        (None, None, None),
        // 주인이 sumun이 아님(가짜 프록시 — WP4·WP15)
        (Some(300), Some(300), None),
    ];
    for &(v4, v6, want) in table {
        assert_eq!(first_pid(v4, v6, sumun), want, "v4={v4:?} v6={v6:?}");
    }
}

#[test]
fn same_exe_compares_paths_not_spelling() {
    let table: &[(&str, &str, bool)] = &[
        (r"D:\a\target\debug\sumun.exe", r"D:\a\target\debug\sumun.exe", true),
        (r"D:\a\target\debug\sumun.exe", r"d:\A\TARGET\debug\SUMUN.EXE", true),
        (r"\\?\D:\a\target\debug\sumun.exe", r"D:\a\target\debug\sumun.exe", true),
        (r"D:/a/target/debug/sumun.exe", r"D:\a\target\debug\sumun.exe", true),
        (r"D:\a\target\debug\sumun.exe", r"D:\a\target\release\sumun.exe", false),
        (r"D:\a\target\debug\sumun.exe", r"D:\a\target\debug\node.exe", false),
        (r"D:\a\target\debug\sumun.exe", r"D:\a\target\debug\sumun.exe.bak", false),
        (r"D:\a\target\debug\sumun.exe", r"C:\a\target\debug\sumun.exe", false),
        (r"D:\a\target\debug\sumun.exe", "", false),
    ];
    for &(a, b, want) in table {
        assert_eq!(same_exe(a, b), want, "{a} vs {b}");
    }
}
