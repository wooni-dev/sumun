//! [APP-5] 웹뷰 환경 판정(X4, 결정 Z1): 환경 변수 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`로 원격 디버깅이 켜졌는가.
//! 켜져 있으면 다른 프로그램이 인증 없이 창에 붙어 기록을 읽고 버튼을 누를 수 있다 [확인됨: app-cases.md run.mjs cdp].
//! - 공백(스페이스·탭 등)으로 나눈 조각 중 대소문자를 무시하고 `--remote-debugging-port`(값 유무 상관없음)
//!   또는 `--remote-debugging-pipe`로 시작하는 것이 있으면 참. `--remote-debugging-address`만으로는 열리지 않아 거짓.
//! - 판정만 한다. 값(포트 번호 등)은 화면에 내보내지 않는다.

/// [WID-3] 원격 디버깅 고정 경고(값을 되비추지 않는다). main은 `proxy_state` 글자 끝에 붙이고, 위젯(ui/widget-frame.js)은
/// 이 글자를 찾아 별도 요소로 보인다(wid3-cases WK6, 결정 WN6 (가)) — 바꾸면 위젯 스크립트도 함께 바꾼다(test/wid/wid3-static.test.ts가 묶음).
pub const WARNING: &str = "⚠ 원격 디버깅이 켜져 있음(다른 프로그램이 기록을 읽고 버튼을 누를 수 있음)";

pub fn remote_debugging(args: &str) -> bool {
    args.split_whitespace().any(|t| {
        let t = t.to_ascii_lowercase();
        t == "--remote-debugging-pipe"
            || t.starts_with("--remote-debugging-pipe=")
            || t == "--remote-debugging-port"
            || t.starts_with("--remote-debugging-port=")
    })
}
