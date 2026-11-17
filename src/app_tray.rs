//! [WID-2] 트레이(wid-cases WD17·WD19·WD21·WD22·WD23, 결정 WJ4 (가)·WJ6 (나)·WJ7 (가)·WJ13 (가)).
//! - 툴팁·메뉴 글자는 `sumun::core::tray`의 함수로만 만든다(기록 글자 없음 — test/wid/wid2-static.test.ts).
//! - 메뉴 id는 `tray::action_of`로만 해석한다(Rust 테스트가 같은 길을 본다).
//! - 표시 갱신은 타이머 스레드 한 곳에서 `TICK_MS`마다, 바뀐 때만(WD21).
//! - 왼쪽 클릭·"창 열기" = main 보이기(WE7), "종료" = 앱 끝(포트·웹뷰 함께, WD23).
//! - [WID-3] "위젯 보이기/숨기기" = 위젯 창 보이기·숨기기(wid3-cases WK4·WK5, 결정 WN2 (가)).
use std::sync::Arc;
use std::time::Duration;

use sumun::core::flow::FlowLog;
use sumun::core::tray::{self, Action, Display};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

/// on = 프록시가 켜졌는가(꺼짐이면 멈춤 메뉴를 쓰지 않는다)
pub fn install<R: Runtime>(app: &tauri::App<R>, log: Arc<FlowLog>, on: bool) -> tauri::Result<()> {
    let pause = MenuItem::with_id(app, "pause", tray::pause_label(false), on, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "창 열기", true, None::<&str>)?;
    // [WID-3] 위젯은 작업 표시줄 단추가 없어 닫으면(숨김) 여기로만 되돌린다(WN2 (가)). 글자는 고정(WD19)
    let widget = MenuItem::with_id(app, "widget", "위젯 보이기/숨기기", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&pause, &show, &widget, &quit])?;
    let first = Display { on, paused: log.paused(), count: log.recorded() };
    let menu_log = log.clone();
    let mut b = TrayIconBuilder::with_id("sumun")
        .tooltip(tray::tooltip(first.on, first.paused, first.count))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, ev| match tray::action_of(ev.id().as_ref()) {
            Some(Action::TogglePause) => {
                if on {
                    tray::toggle_pause(&menu_log);
                }
            }
            Some(Action::Show) => show_main(app),
            Some(Action::Quit) => app.exit(0),
            Some(Action::ToggleWidget) => toggle_widget(app),
            None => {}
        })
        .on_tray_icon_event(|t, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show_main(t.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    let t = b.build(app)?;
    std::thread::spawn(move || {
        let mut prev = Some(first);
        loop {
            std::thread::sleep(Duration::from_millis(tray::TICK_MS));
            let now = Display { on, paused: log.paused(), count: log.recorded() };
            if let Some(d) = tray::changed(prev, now) {
                let _ = t.set_tooltip(Some(tray::tooltip(d.on, d.paused, d.count)));
                let _ = pause.set_text(tray::pause_label(d.paused));
                prev = Some(d);
            }
        }
    });
    Ok(())
}

/// [WID-3] 위젯 보이기/숨기기. 위젯에는 set_focus를 부르지 않는다(WK3 — 앞 창이 되지 않음). 최소화돼 있을 때만 되살린다
pub fn toggle_widget<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("widget") {
        let minimized = w.is_minimized().unwrap_or(false);
        if w.is_visible().unwrap_or(false) && !minimized {
            let _ = w.hide();
        } else {
            if minimized {
                let _ = w.unminimize();
            }
            let _ = w.show();
        }
    }
}

/// 숨긴 main을 다시 보인다(사용자가 트레이를 눌렀을 때만 앞으로 — WE6·WE7)
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
