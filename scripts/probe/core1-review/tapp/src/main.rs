// [CORE-1 검토] 실측용 Tauri 앱. 웹뷰의 JS가 report 명령으로 관찰 결과를 stdout에 남긴다.
// 인자: --ext <포트>(외부 역할 서버) --secs <초>(자동 종료) --data <폴더>(WebView2 사용자 데이터, %TEMP% 아래)
use std::io::Write;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn report(msg: String, webview: tauri::Webview) -> String {
    let url = webview.url().map(|u| u.to_string()).unwrap_or_default();
    println!("REPORT [{}] [{url}] {msg}", webview.label());
    let _ = std::io::stdout().flush();
    "ok".into()
}

#[tauri::command]
fn cfg() -> serde_json::Value {
    let a: Vec<String> = std::env::args().collect();
    let get = |k: &str| a.iter().position(|x| x == k).and_then(|i| a.get(i + 1)).cloned().unwrap_or_default();
    serde_json::json!({ "ext": get("--ext") })
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let get = |k: &str| a.iter().position(|x| x == k).and_then(|i| a.get(i + 1)).cloned().unwrap_or_default();
    let secs: u64 = get("--secs").parse().unwrap_or(12);
    let data = get("--data");
    println!("PID {}", std::process::id());
    let _ = std::io::stdout().flush();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![report, cfg])
        .setup(move |app| {
            let mut b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("core1probe").inner_size(500.0, 300.0);
            if !data.is_empty() {
                b = b.data_directory(data.clone().into());
            }
            b.build()?;
            let h = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(secs));
                println!("EXIT");
                let _ = std::io::stdout().flush();
                h.exit(0);
            });
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("run");
}
