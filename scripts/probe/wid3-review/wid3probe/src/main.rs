// [WID-3 검토] 실험 앱. sumun 코드는 바꾸지 않고 위젯 창이 생겼을 때의 Tauri·WebView2·Windows 동작을 잰다.
// 인자:
//   --port=P            127.0.0.1:P 리스너(창을 닫은 뒤 포트가 남는지 보려고)
//   --pos=X,Y           위젯 위치(논리 좌표). 화면 밖 값도 그대로 넘긴다
//   --size=W,H          위젯 크기(논리)
//   --focusable         위젯 focusable(true)(기본은 false = 앞 창이 되지 않게)
//   --decorated         위젯 테두리·제목 줄 있음(기본은 없음)
//   --reshow-ms=N       N ms 뒤 위젯 hide → 0.5초 뒤 show (show가 앞 창을 빼앗는지), 다시 N ms 뒤 set_focus
// main: 닫기 = 숨김(sumun WID-2와 같음), 이동 처리기 own. widget: 이동 처리기 own, 닫기는 Tauri 기본.
use std::net::TcpListener;
use std::time::Duration;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn ping() -> &'static str { "pong" }
#[tauri::command]
fn secret() -> &'static str { "SECRET-MARK-WID3" }

fn own(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none()
}

fn pair(args: &[String], key: &str) -> Option<(f64, f64)> {
    let v = args.iter().find_map(|a| a.strip_prefix(key))?;
    let (a, b) = v.split_once(',')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port: u16 = args.iter().find_map(|a| a.strip_prefix("--port=").and_then(|v| v.parse().ok())).unwrap_or(0);
    let pos = pair(&args, "--pos=").unwrap_or((700.0, 80.0));
    let size = pair(&args, "--size=").unwrap_or((260.0, 120.0));
    let focusable = args.iter().any(|a| a == "--focusable");
    let decorated = args.iter().any(|a| a == "--decorated");
    let reshow: Option<u64> = args.iter().find_map(|a| a.strip_prefix("--reshow-ms=").and_then(|v| v.parse().ok()));
    let l = TcpListener::bind(("127.0.0.1", port)).expect("bind");
    std::thread::spawn(move || for s in l.incoming() { drop(s); });
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ping, secret])
        .setup(move |app| {
            let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("wid3probe-main").inner_size(420.0, 260.0).position(80.0, 360.0).on_navigation(own).build()?;
            let hide = main.clone();
            main.on_window_event(move |e| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = hide.hide();
                }
            });
            WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("widget.html".into()))
                .title("wid3probe-widget")
                .inner_size(size.0, size.1)
                .position(pos.0, pos.1)
                .always_on_top(true)
                .skip_taskbar(true)
                .decorations(decorated)
                .resizable(false)
                .focusable(focusable)
                .focused(false)
                .on_navigation(own)
                .build()?;
            if let Some(ms) = reshow {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(ms));
                    let w = h.get_webview_window("widget").unwrap();
                    let _ = w.hide();
                    std::thread::sleep(Duration::from_millis(500));
                    let _ = w.show();
                    std::thread::sleep(Duration::from_millis(ms));
                    let _ = w.set_focus();
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("run");
}
