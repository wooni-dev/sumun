//! [APP-5] 웹뷰 환경 판정(X4, 결정 Z1): 환경 변수 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`로 원격 디버깅이 켜졌는가.
//! 켜져 있으면 다른 프로그램이 인증 없이 창에 붙어 기록을 읽고 버튼을 누를 수 있다 [확인됨: app-cases.md run.mjs cdp].
//! - 공백(스페이스·탭 등)으로 나눈 조각 중 대소문자를 무시하고 `--remote-debugging-port`(값 유무 상관없음)
//!   또는 `--remote-debugging-pipe`로 시작하는 것이 있으면 참. `--remote-debugging-address`만으로는 열리지 않아 거짓.
//! - 판정만 한다. 값(포트 번호 등)은 화면에 내보내지 않는다.

pub fn remote_debugging(args: &str) -> bool {
    args.split_whitespace().any(|t| {
        let t = t.to_ascii_lowercase();
        t == "--remote-debugging-pipe"
            || t.starts_with("--remote-debugging-pipe=")
            || t == "--remote-debugging-port"
            || t.starts_with("--remote-debugging-port=")
    })
}
