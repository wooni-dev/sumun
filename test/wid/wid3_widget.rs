// [WID-3] 위젯 창 틀의 판정(wid3-cases WK7·WK10·WK4, 결정 WN2·WN3·WN4 (가)) — 새 동작
// - widget_page: 위젯 창은 자기 화면 widget.html에만 머문다(쿼리·조각만 다를 수 있음). main 화면·다른 경로·바깥 주소는 거짓.
// - place: 주 모니터 작업 영역(물리 픽셀)과 배율로 위젯의 논리 위치 = 오른쪽 아래(여백 MARGIN). 작업 영역이 위젯보다 작으면 왼쪽 위에 맞춘다.
// - 트레이 메뉴 id "widget" = 위젯 보이기/숨기기(WN2 — 작업 표시줄 단추가 없는 위젯을 되돌리는 길).
// 표 하나에 참·거짓을 섞어 상수 stub이 어느 쪽으로도 통과하지 않게 한다. 실패 유형이 assertion이 되도록 assert_eq!를 쓴다.
use sumun::core::tray::{action_of, Action};
use sumun::core::widget::{place, widget_page, HEIGHT, MARGIN, WIDTH};

#[test]
fn widget_window_stays_on_widget_page() {
    let table: &[(&str, bool)] = &[
        ("http://tauri.localhost/widget.html", true),
        ("http://tauri.localhost/widget.html?own=1", true),
        ("http://tauri.localhost/widget.html#top", true),
        // main 화면(WK7 — 늘 위 창에 전체 URL 목록이 뜨지 않게)
        ("http://tauri.localhost/index.html", false),
        ("http://tauri.localhost/index.html?from=widget", false),
        ("http://tauri.localhost/", false),
        ("http://tauri.localhost/widget.html/../index.html", false),
        ("http://tauri.localhost/widget.htmlx", false),
        ("http://tauri.localhost/widget.html.evil", false),
        ("http://tauri.localhost/widget.html/x", false),
        ("http://tauri.localhost/Widget.html", false),
        ("http://tauri.localhost/sub/widget.html", false),
        // 바깥·비슷한 주소
        ("http://tauri.localhost:20000/widget.html", false),
        ("http://tauri.localhost@127.0.0.1:20000/widget.html", false),
        ("https://tauri.localhost/widget.html", false),
        ("HTTP://tauri.localhost/widget.html", false),
        ("http://127.0.0.1:20000/widget.html", false),
        ("http://ipc.localhost/widget.html", false),
        ("", false),
    ];
    let got: Vec<(&str, bool)> = table.iter().map(|(u, _)| (*u, widget_page(u))).collect();
    assert_eq!(got, table.to_vec());
}

#[test]
fn widget_is_placed_bottom_right_inside_work_area() {
    let (w, h, m) = (WIDTH, HEIGHT, MARGIN);
    let cases: Vec<((i32, i32, u32, u32, f64), (f64, f64))> = vec![
        // 1280×672 작업 영역, 배율 1
        ((0, 0, 1280, 672, 1.0), (1280.0 - w - m, 672.0 - h - m)),
        // 물리 1920×1032, 배율 1.5 → 논리 1280×688
        ((0, 0, 1920, 1032, 1.5), (1280.0 - w - m, 688.0 - h - m)),
        // 원점이 있는 작업 영역(작업 표시줄이 왼쪽·위)
        ((100, 50, 1280, 672, 1.0), (1380.0 - w - m, 722.0 - h - m)),
        // 주 모니터 왼쪽의 음수 원점
        ((-1920, 0, 1920, 1040, 1.0), (0.0 - w - m, 1040.0 - h - m)),
        // 위젯보다 작은 작업 영역 → 왼쪽 위에 맞춤(화면 밖 0)
        ((0, 0, 300, 150, 1.0), (0.0, 0.0)),
        ((40, 30, 200, 100, 2.0), (20.0, 15.0)),
    ];
    let got: Vec<(f64, f64)> = cases.iter().map(|((x, y, ww, hh, s), _)| place(*x, *y, *ww, *hh, *s)).collect();
    let want: Vec<(f64, f64)> = cases.iter().map(|(_, p)| *p).collect();
    assert_eq!(got, want);
    // 고정 크기(WN3)는 경고 한 줄과 줄 몇 개가 들어갈 만큼
    assert_eq!((w >= 280.0, h >= 160.0, m > 0.0), (true, true, true), "위젯 고정 크기·여백");
}

#[test]
fn tray_menu_widget_id_toggles_widget() {
    let ids: Vec<Option<Action>> = ["widget", "pause", "show", "quit", "Widget", "widget "].iter().map(|i| action_of(i)).collect();
    assert_eq!(ids, vec![Some(Action::ToggleWidget), Some(Action::TogglePause), Some(Action::Show), Some(Action::Quit), None, None]);
}
