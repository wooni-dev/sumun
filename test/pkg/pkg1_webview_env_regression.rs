// [PKG-1] 회귀(구현 전에도 통과): 원격 디버깅과 무관한 인자는 원격 디버깅이 아니다(docs/ai/pkg-cases.md W1)
use sumun::core::webview_env::remote_debugging;

#[test]
fn unrelated_switches_are_not_remote_debugging() {
    for v in [
        "--remote-debugging-address=127.0.0.1",
        "--remote-allow-origins=*",
        "--enable-logging",
        "--disable-features=msWebOOUI",
        "remote-debugging-port=9222",
        "-remote-debugging-address=127.0.0.1",
    ] {
        assert_eq!(remote_debugging(v), false, "원격 디버깅 아님: {v:?}");
    }
}
