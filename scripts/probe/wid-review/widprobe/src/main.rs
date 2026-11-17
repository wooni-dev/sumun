// [WID 검토] 실험 앱. 인자: --port=P(127.0.0.1에 리스너 — 창을 닫은 뒤 포트가 남는지 보려고),
// --widget-nav(위젯 창에 on_navigation을 걸지 않음 = 기본) / --widget-guard(위젯에도 같은 차단).
// 환경 변수 WIDPROBE_TIP = 트레이 툴팁·메뉴 글자.
use std::net::TcpListener;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn ping() -> &'static str { "pong" }
#[tauri::command]
fn secret() -> &'static str { "SECRET-MARK-WID" }

fn own(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port: u16 = args.iter().find_map(|a| a.strip_prefix("--port=").and_then(|v| v.parse().ok())).unwrap_or(0);
    let guard = args.iter().any(|a| a == "--widget-guard");
    let l = TcpListener::bind(("127.0.0.1", port)).expect("bind");
    std::thread::spawn(move || for s in l.incoming() { drop(s); });
    let tip = std::env::var("WIDPROBE_TIP").unwrap_or_else(|_| "widprobe".into());
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ping, secret])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("widprobe-main").inner_size(500.0, 300.0).on_navigation(own).build()?;
            let mut w = WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("widget.html".into()))
                .title("widprobe-widget").inner_size(300.0, 150.0).always_on_top(true).skip_taskbar(true).decorations(false);
            if guard { w = w.on_navigation(own); }
            w.build()?;
            let item = MenuItem::with_id(app, "t", &tip, true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&item])?;
            TrayIconBuilder::with_id("probe").icon(app.default_window_icon().unwrap().clone()).tooltip(&tip).menu(&menu).build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("run");
}
