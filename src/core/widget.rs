//! [WID-3] 위젯 창 틀의 판정(wid3-cases WK7·WK10·WK11, 결정 WN3·WN4 (가)). Tauri 없이 판정만 한다 — 창은 src/app.rs가 만든다.
//! - 크기는 고정(WN3 — 저장하지 않음). 경고 한 줄과 WID-4의 줄 몇 개가 들어가는 크기.
//! - 위치는 주 모니터 작업 영역의 오른쪽 아래(main의 상태 글자는 창 위쪽이라 가리지 않게 — WK11). 작업 영역이 위젯보다 작으면
//!   왼쪽 위에 맞춰 화면 밖으로 나가지 않게 한다(WK10).
//! - 위젯 창이 머물 수 있는 화면은 `widget.html` 하나(WN4 — 늘 위 창에 main 목록이 뜨지 않게). 주소는 해석하지 않고 글자 그대로 본다.

/// 위젯 창 안쪽 크기(논리 픽셀)
pub const WIDTH: f64 = 320.0;
pub const HEIGHT: f64 = 200.0;
/// 작업 영역 가장자리와의 여백(논리 픽셀)
pub const MARGIN: f64 = 16.0;

/// 작업 영역(물리 픽셀: 원점 x·y, 너비·높이)과 배율 → 위젯의 논리 위치
pub fn place(work_x: i32, work_y: i32, work_w: u32, work_h: u32, scale: f64) -> (f64, f64) {
    let s = if scale > 0.0 { scale } else { 1.0 };
    let (left, top) = (work_x as f64 / s, work_y as f64 / s);
    let (right, bottom) = ((work_x as f64 + work_w as f64) / s, (work_y as f64 + work_h as f64) / s);
    let x = right - WIDTH - MARGIN;
    let y = bottom - HEIGHT - MARGIN;
    (if x < left { left } else { x }, if y < top { top } else { y })
}

const PAGE: &str = "http://tauri.localhost/widget.html";

/// 위젯 창의 이동 허용: `http://tauri.localhost/widget.html` 그대로이거나 그 뒤가 `?`·`#`로 시작할 때만
pub fn widget_page(url: &str) -> bool {
    match url.strip_prefix(PAGE) {
        Some(rest) => rest.is_empty() || rest.starts_with('?') || rest.starts_with('#'),
        None => false,
    }
}
