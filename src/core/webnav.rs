//! [WID-1] 웹뷰 요청 가로채기의 판정(wid-cases WD1, 결정 WJ1 (가)).
//! 앱 자신의 주소만 웹뷰 밖으로 보내지 않고 처리한다: 화면 자산 `http://tauri.localhost/…`, IPC `http://ipc.localhost/…`
//! (둘 다 wry가 사용자 지정 프로토콜로 웹뷰 안에서 답한다). 그 밖은 모두 막는다.
//! 주소를 해석하지 않고 **앞부분 글자 그대로** 비교한다 — 웹뷰가 넘기는 주소에 사용자 정보가 남아 있을 수 있다
//! (`http://tauri.localhost@127.0.0.1:D/` [확인됨: scripts/probe/wid1/block.mjs]). 끝의 `/`까지 비교해 포트·끝 점·더 긴 이름을 뺀다.

const OWN: [&str; 2] = ["http://tauri.localhost/", "http://ipc.localhost/"];

pub fn own_request(uri: &str) -> bool {
    OWN.iter().any(|p| uri.starts_with(p))
}
