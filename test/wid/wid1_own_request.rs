// [WID-1] 웹뷰 요청 가로채기의 판정(WD1, 결정 WJ1 (가)): 앱 자신의 주소(화면 자산 http://tauri.localhost/, IPC http://ipc.localhost/)만 통과 — 새 동작
// 웹뷰가 넘기는 주소는 정규화돼 있다고 보고 글자 그대로의 앞부분만 본다. 비슷하게 생긴 바깥 주소는 모두 막는다.
// 표 하나에 통과·막음을 섞어 상수 stub이 어느 쪽으로도 통과하지 않게 한다. 실패 유형이 assertion이 되도록 assert_eq!를 쓴다.
use sumun::core::webnav::own_request;

fn check(table: &[(&str, bool)]) {
    let got: Vec<(&str, bool)> = table.iter().map(|(u, _)| (*u, own_request(u))).collect();
    assert_eq!(got, table.to_vec());
}

#[test]
fn outside_addresses_that_look_like_own_are_blocked() {
    check(&[
        // 긍정 전제: 앱 자신의 화면은 통과
        ("http://tauri.localhost/index.html", true),
        // WD1 변형 — 모두 바깥
        ("http://127.0.0.1:20000/nav-href?secret=1", false),
        ("http://wid-nav.localhost:20000/nav-name", false),
        ("http://tauri.localhost:20000/nav-tauri-port", false),
        ("http://tauri.localhost.:20000/", false),
        ("http://tauri.localhost./index.html", false),
        ("http://tauri.localhost@127.0.0.1:20000/", false),
        ("http://tauri.localhost.evil.example/", false),
        ("http://tauri.localhostx/", false),
        ("https://tauri.localhost/index.html", false),
        ("HTTP://127.0.0.1:20000/", false),
        ("http://ipc.localhost:20000/", false),
        ("http://ipc.localhost.evil.example/", false),
        ("ws://127.0.0.1:20000/nav-ws", false),
        ("file:///C:/Windows/win.ini", false),
        ("http://localhost/", false),
        ("http://[::1]:20000/", false),
        ("", false),
        ("http://tauri.localhost", false),
    ]);
}

#[test]
fn own_assets_and_ipc_pass() {
    check(&[
        ("http://tauri.localhost/", true),
        ("http://tauri.localhost/index.html?own=1", true),
        ("http://tauri.localhost/index.html#frag", true),
        ("http://tauri.localhost/main.js", true),
        ("http://tauri.localhost/style.css", true),
        ("http://ipc.localhost/proxy_state", true),
        ("http://ipc.localhost/flows_since", true),
        // 긍정 전제: 바깥은 막음
        ("http://127.0.0.1:20000/", false),
    ]);
}
