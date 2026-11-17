// [WID-1 실측] 실험 앱. 인자: --block(바깥 요청을 WebResourceRequested에서 403으로 바꿈). 없으면 on_navigation만(지금 sumun과 같음).
// 막은 주소는 stderr에 "blocked <주소>"로 찍는다(실험용 — 제품은 찍지 않는다).
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn ping() -> &'static str { "pong" }
#[tauri::command]
fn secret() -> &'static str { "SECRET-MARK-WID1" }

fn own(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none()
}

fn own_request(uri: &str) -> bool {
    uri.starts_with("http://tauri.localhost/") || uri.starts_with("http://ipc.localhost/")
}

fn block(w: &tauri::WebviewWindow) {
    w.with_webview(|pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use webview2_com::WebResourceRequestedEventHandler;
        use windows::core::{Interface, HSTRING, PWSTR};
        let core = pw.controller().CoreWebView2().expect("CoreWebView2");
        let env = pw.environment();
        let f = HSTRING::from("*");
        match core.cast::<ICoreWebView2_22>() {
            Ok(c22) => {
                eprintln!("filter: ICoreWebView2_22");
                c22.AddWebResourceRequestedFilterWithRequestSourceKinds(&f, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL).expect("filter22")
            }
            Err(_) => {
                eprintln!("filter: old");
                core.AddWebResourceRequestedFilter(&f, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL).expect("filter")
            }
        }
        let mut token: i64 = 0;
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let req = args.Request()?;
                let mut uri = PWSTR::null();
                req.Uri(&mut uri)?;
                let u = webview2_com::take_pwstr(uri);
                if !own_request(&u) {
                    eprintln!("blocked {u}");
                    let resp = env.CreateWebResourceResponse(None, 403, &HSTRING::from("Forbidden"), &HSTRING::new())?;
                    args.SetResponse(&resp)?;
                }
                Ok(())
            })),
            &mut token,
        )
        .expect("add_WebResourceRequested");
        eprintln!("block handler attached");
    })
    .expect("with_webview");
}

fn main() {
    let blocking = std::env::args().any(|a| a == "--block");
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ping, secret])
        .setup(move |app| {
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("blockprobe-main").inner_size(500.0, 300.0).on_navigation(own).build()?;
            if blocking { block(&w); }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("run");
}
