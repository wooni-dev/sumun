//! [WID-1] 창 안 이동·요청 차단(wid-cases WD1, 결정 WJ1 (가)).
//! Tauri `on_navigation`(WebView2 NavigationStarting 취소)은 요청 머리가 목적지에 닿은 뒤라 막지 못한다 [확인됨: scripts/probe/wid1/block.mjs].
//! 그래서 WebView2 WebResourceRequested에 거르개 `*`(모든 자원 종류·모든 요청 출처)를 걸고, 앱 자신의 주소(`own_request`)가 아니면
//! 네트워크로 보내지 않고 빈 403 응답을 준다. wry의 사용자 지정 프로토콜 처리기는 자기 주소만 다루므로 함께 둔다.
//! 창(웹뷰)을 만들 때마다 이 함수를 불러야 한다 — test/wid/wid1-static.test.ts가 창 만들기 수와 부름 수를 맞춰 본다(WD3).

/// 처리기를 다는 데 실패하면 창을 닫고 앱을 끝낸다(차단 없이 창이 남지 않게). 실패 내용 대신 고정 문구만 stderr로(C30).
#[cfg(windows)]
pub fn block_outside_requests<R: tauri::Runtime>(w: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    use tauri::Manager;
    let app = w.app_handle().clone();
    w.with_webview(move |pw| {
        // SAFETY: with_webview의 닫힘은 웹뷰를 만든 주 스레드에서 돈다. 넘겨받은 COM 객체만 쓴다.
        if unsafe { attach(&pw) }.is_err() {
            // 출력 매크로 대신 고정 바이트만 쓴다(C30 — 제품 코드에 출력 매크로 없음, guard.rs와 같은 방식)
            use std::io::Write;
            let _ = std::io::stderr().write_all("sumun: 창의 바깥 요청 차단을 걸지 못해 끝냅니다\n".as_bytes());
            app.exit(1);
        }
    })
}

#[cfg(windows)]
unsafe fn attach(pw: &tauri::webview::PlatformWebview) -> windows::core::Result<()> {
    use sumun::core::webnav::own_request;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::WebResourceRequestedEventHandler;
    use windows::core::{Interface, HSTRING, PWSTR};
    unsafe {
        let core = pw.controller().CoreWebView2()?;
        let env = pw.environment();
        let all = HSTRING::from("*");
        // 새 API는 iframe·워커 등 모든 요청 출처를 함께 거른다. 없으면(옛 WebView2) 옛 API
        match core.cast::<ICoreWebView2_22>() {
            Ok(c22) => c22.AddWebResourceRequestedFilterWithRequestSourceKinds(&all, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL)?,
            Err(_) => core.AddWebResourceRequestedFilter(&all, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
        }
        let mut token: i64 = 0;
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Request()?.Uri(&mut uri)?;
                if !own_request(&webview2_com::take_pwstr(uri)) {
                    let resp = env.CreateWebResourceResponse(None, 403, &HSTRING::from("Forbidden"), &HSTRING::new())?;
                    args.SetResponse(&resp)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}

/// Windows 밖(Mac — MAC 큰 단위)에서는 아직 차단 수단이 없다. 차단 없이 창을 열지 않는다.
#[cfg(not(windows))]
pub fn block_outside_requests<R: tauri::Runtime>(_w: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    compile_error!("WID-1: 이 플랫폼의 웹뷰 요청 차단이 아직 없습니다");
}
