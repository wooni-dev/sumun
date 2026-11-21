//! [WID-2] 트레이(wid-cases WD17·WD19·WD21·WD22·WD23, 결정 WJ4 (가)·WJ6 (나)·WJ7 (가)·WJ13 (가)).
//! - 툴팁·메뉴 글자는 `sumun::core::tray`의 함수로만 만든다(기록 글자 없음 — test/wid/wid2-static.test.ts).
//! - 메뉴 id는 `tray::action_of`로만 해석한다(Rust 테스트가 같은 길을 본다).
//! - 표시 갱신은 타이머 스레드 한 곳에서 `TICK_MS`마다, 바뀐 때만(WD21).
//! - 왼쪽 클릭·"창 열기" = main 보이기(WE7), "종료" = 앱 끝(포트·웹뷰 함께, WD23).
//! - [WID-3] "위젯 보이기/숨기기" = 위젯 창 보이기·숨기기(wid3-cases WK4·WK5, 결정 WN2 (가)).
//! - [PKG-4] "종료" 때 시스템 프록시가 이 프로세스 포트를 가리키면 확인 창(예/아니오, 기본 아니오 — pkg-cases K17·W3).
use std::sync::Arc;
use std::time::Duration;

use sumun::core::flow::FlowLog;
use sumun::core::sysproxy;
use sumun::core::tray::{self, Action, Display};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

/// on = 프록시가 켜졌는가(꺼짐이면 멈춤 메뉴를 쓰지 않는다)
/// [WID-6] port = 잡은 포트(툴팁에 보임 — 결정 15). 잘못된 인자·사용 중이면 None
pub fn install<R: Runtime>(app: &tauri::App<R>, log: Arc<FlowLog>, on: bool, port: Option<u16>) -> tauri::Result<()> {
    let pause = MenuItem::with_id(app, "pause", tray::pause_label(false), on, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "창 열기", true, None::<&str>)?;
    // [WID-3] 위젯은 작업 표시줄 단추가 없어 닫으면(숨김) 여기로만 되돌린다(WN2 (가)). 글자는 고정(WD19)
    let widget = MenuItem::with_id(app, "widget", "위젯 보이기/숨기기", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&pause, &show, &widget, &quit])?;
    let first = Display { on, paused: log.paused(), count: log.recorded() };
    let menu_log = log.clone();
    let mut b = TrayIconBuilder::with_id("sumun")
        .tooltip(tray::tooltip_at(port, first.on, first.paused, first.count))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, ev| match tray::action_of(ev.id().as_ref()) {
            Some(Action::TogglePause) => {
                if on {
                    tray::toggle_pause(&menu_log);
                }
            }
            Some(Action::Show) => show_main(app),
            Some(Action::Quit) => quit_app(app, port),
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
                let _ = t.set_tooltip(Some(tray::tooltip_at(port, d.on, d.paused, d.count)));
                let _ = pause.set_text(tray::pause_label(d.paused));
                prev = Some(d);
            }
        }
    });
    Ok(())
}

/// [PKG-4] 트레이 "종료": 지금 시스템 프록시를 다시 읽어 이 프로세스가 bind한 포트를 가리키면 확인 창을 보이고,
/// "예"일 때만 끝낸다(K17). 다른 sumun의 포트·포트를 못 잡은 실행은 묻지 않는다(K32·W3). 설정은 바꾸지 않는다(D11 (가))
fn quit_app<R: Runtime>(app: &AppHandle<R>, port: Option<u16>) {
    if !sysproxy::exit_warning(&sysproxy::read(), port) || confirm_quit() {
        app.exit(0);
    }
}

/// 고정 글자 확인 창(sysproxy::EXIT_WARNING). 기본 단추는 "아니오"
#[cfg(windows)]
fn confirm_quit() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO};
    let text: Vec<u16> = sysproxy::EXIT_WARNING.encode_utf16().chain(Some(0)).collect();
    // SAFETY: NUL로 끝나는 고정 글자와 부모 창 없음
    let r = unsafe {
        MessageBoxW(None, windows::core::PCWSTR(text.as_ptr()), windows::core::w!("sumun"), MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND | MB_TOPMOST)
    };
    r == IDYES
}

#[cfg(not(windows))]
fn confirm_quit() -> bool {
    true
}

/// [WID-3] 위젯 보이기/숨기기. 위젯은 앞 창이 되지 않는다(WK3): set_focus를 부르지 않고, 보일 때도 활성화하지 않는다.
/// tao의 show()는 처음 만들 때만 활성화 없이 보이고 그 뒤에는 SW_SHOW(활성화)라 쓰지 않는다(O26 — 3bae9e3).
pub fn toggle_widget<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("widget") {
        if w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_no_activate(&w);
        }
    }
}

/// 활성화 없이 보이기(최소화돼 있으면 활성화 없이 되살림). 보임 판정 is_visible은 tao가 IsWindowVisible을 그대로 읽는다
#[cfg(windows)]
fn show_no_activate<R: Runtime>(w: &tauri::WebviewWindow<R>) {
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
    if let Ok(h) = w.hwnd() {
        // SAFETY: 이 앱이 만든 살아 있는 창의 핸들. ShowWindow는 창 상태만 바꾼다
        let _ = unsafe { ShowWindow(h, SW_SHOWNOACTIVATE) };
    }
}

/// Windows 밖(MAC 큰 단위)은 아직 없다 — 창 차단(app_nav)이 먼저 컴파일을 막는다
#[cfg(not(windows))]
fn show_no_activate<R: Runtime>(w: &tauri::WebviewWindow<R>) {
    let _ = w.show();
}

/// 숨긴 main을 다시 보인다(사용자가 트레이를 눌렀을 때만 앞으로 — WE6·WE7)
/// [WID-7] 보이기 + 보통 앞 창 요청만(WID 보고서 결정 5). tao set_focus는 권한이 없으면 가짜 Alt 입력을 보내므로 쓰지 않는다 —
/// 트레이 숨은 창은 메시지를 누가 보냈는지 보지 않는다(wid2b-cases §7). 사람이 클릭하면 Windows가 앞 창 권한을 준다 [추측: Windows 앞 창 규칙]
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        #[cfg(windows)]
        if let Ok(h) = w.hwnd() {
            // SAFETY: 이 앱이 만든 살아 있는 창의 핸들. 앞 창 요청만 한다(권한이 없으면 Windows가 거절)
            let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(h) };
        }
    }
}
