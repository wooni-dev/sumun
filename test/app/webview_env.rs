// [APP-5] 원격 디버깅 판정(X4, 결정 Z1): WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 값에 원격 디버깅 인자가 있는가 — 새 동작
// 실패 메시지가 "assertion … failed"가 되도록 assert_eq!(조건, 기대, 글)을 쓴다(실행기의 실패 유형 판정).
use sumun::core::webview_env::remote_debugging;

#[test]
fn remote_debugging_port_and_pipe_in_any_form_are_detected_and_others_are_not() {
    for v in [
        "--remote-debugging-port=9222",
        "--remote-debugging-port=0",
        "--remote-debugging-pipe",
        "  --remote-debugging-port=9222  ",
        "--REMOTE-DEBUGGING-PORT=9222",
        "--Remote-Debugging-Pipe",
        "--proxy-server=127.0.0.1:1 --remote-debugging-port=9222",
        "--enable-automation\t--remote-debugging-port=0 --user-data-dir=x",
        "--remote-debugging-port",
    ] {
        assert_eq!(remote_debugging(v), true, "원격 디버깅으로 봐야 함: {v:?}");
    }
    // 환경 변수가 없거나 원격 디버깅 인자가 없으면 경고하지 않는다(X4 긍정 전제의 반대쪽)
    for v in [
        "",
        "   ",
        "--proxy-server=127.0.0.1:1",
        "--enable-automation --user-data-dir=x",
        "--remote-debugging-address=127.0.0.1", // 주소만으로는 열리지 않는다
        "remote-debugging-port=9222",          // 앞에 --가 없는 조각은 인자가 아님
    ] {
        assert_eq!(remote_debugging(v), false, "원격 디버깅 아님: {v:?}");
    }
}
