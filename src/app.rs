//! [CORE-1] Tauri 창: 프록시 상태와 기록을 보여 준다.
//! 창이 부를 수 있는 명령은 proxy_state·flows_since·set_paused·paused뿐이다(build.rs 목록 + capabilities/default.json, R3·V1).
//! [APP-1] flow_detail, [NET-4b] collector_state(main만 — D-B1), [NET-6] conns_since(main만 — net6-cases V1)를 더했다.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Deserialize;

use sumun::core::allow::Settings;
use sumun::core::dest::Net;
use sumun::core::filter::Filter;
use sumun::core::flow::{Flow, FlowLog, WINDOW_BYTES, WINDOW_ROWS};
use sumun::core::net_client_win::WinOs;
use sumun::core::net_link::{ConnPage, ConnQuery, NetLink};
use sumun::core::view::{view, view_decoded, DetailView};
use sumun::core::{guard, listen, net_client, net_client_win, port, relay, sysproxy, webview_env, widget};
use tauri::webview::PageLoadEvent;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

struct AppState {
    log: Arc<FlowLog>,
    // 창을 만들기 전에 정해진다 — 실제 bind 결과보다 먼저 "켜짐"이 보이지 않게(W10)
    state: String,
    // [APP-5] 시작 때 웹뷰 원격 디버깅이 켜져 있었는가(X4)
    remote_debug: bool,
    // [PKG-2] 웹뷰 데이터 폴더를 따로 지정했는가(K8 — 경고만)
    data_folder: bool,
    // [PKG-4] 시작 때 본 시스템 프록시: 이 포트를 남이 쓰는데 가리킴(K31), 아무도 받지 않는 이 PC 포트를 가리킴(K28)
    held: bool,
    stale: bool,
    // [PKG-7] 시스템 프록시가 가리키는 이 PC 포트를 sumun이 아닌 프로그램이 받음(F4)
    foreign: bool,
    // [NET-4b] 수집기 상태와 받은 연결 줄(실행 스레드가 채움)
    net: NetLink,
}

// [PKG-2] 웹뷰 폴더: 설정과 같은 기준 `<LOCALAPPDATA>\sumun\webview`(F5·K36). 기준이 이상하면 Tauri 기본(app_local_data_dir).
// WEBVIEW2_USER_DATA_FOLDER 환경 변수는 WebView2가 이 값보다 우선한다 [추측: MS 문서] — 그때는 경고(K8)
fn webview_dir<R: tauri::Runtime>(app: &impl Manager<R>) -> std::path::PathBuf {
    webview_env::data_dir(std::env::var_os("LOCALAPPDATA").as_ref())
        .or_else(|| app.path().app_local_data_dir().ok())
        .unwrap_or_default()
}

// [CORE-5] 기록을 멈춘 동안은 글자 뒤에 " · 기록 멈춤"(V4 — 중계는 계속이라 "켜짐"은 그대로)
// [CORE-5d] 보관 상한 때문에 지운 줄이 있으면 " · 지운 기록 N건"(N14·S2 — 다른 프로그램이 기록을 밀어낼 수 있음을 알 수 있게)
#[tauri::command]
fn proxy_state(st: tauri::State<'_, AppState>) -> String {
    let mut s = st.state.clone();
    let evicted = st.log.evicted();
    if evicted > 0 {
        s.push_str(&format!(" · 지운 기록 {evicted}건"));
    }
    if st.log.paused() {
        s.push_str(" · 기록 멈춤");
    }
    // [APP-5] 고정 경고(Z1 — 디버그 빌드는 경고만, 릴리스 시작 거부는 PKG). 환경 변수 값은 되비추지 않는다
    // [WID-3] 문구는 상수 하나 — 위젯이 같은 글자를 찾아 별도 요소로 보인다(WN6)
    if st.remote_debug {
        s.push_str(" · ");
        s.push_str(webview_env::WARNING);
    }
    if st.data_folder {
        s.push_str(" · ");
        s.push_str(webview_env::DATA_WARNING);
    }
    // [PKG-4] 고정 경고(설정 값은 되비추지 않는다)
    if st.held {
        s.push_str(" · ");
        s.push_str(sysproxy::HELD_WARNING);
    }
    if st.stale {
        s.push_str(" · ");
        s.push_str(sysproxy::STALE_WARNING);
    }
    if st.foreign {
        s.push_str(" · ");
        s.push_str(sysproxy::FOREIGN_WARNING);
    }
    s
}

// [CORE-5] 기록 멈춤·재개(Q4 (나)). 원하는 상태를 받는다(N8 (가)) — 인자가 bool이 아니거나 없으면 Tauri가 거절한다(V2).
// 돌려주는 값 = 바뀐 뒤의 코어 상태
#[tauri::command]
fn set_paused(paused: bool, st: tauri::State<'_, AppState>) -> bool {
    st.log.set_paused(paused);
    st.log.paused()
}

// [CORE-5] 창의 버튼 글자를 코어 상태에 맞추려고 묻는다
#[tauri::command]
fn paused(st: tauri::State<'_, AppState>) -> bool {
    st.log.paused()
}

// [APP-3] 창이 보내는 필터(Z10 — 매 조회마다). 빠진 칸은 빈 값(조건 없음), 모르는 칸은 거절
#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct FilterArgs {
    host: String,
    methods: Vec<String>,
    statuses: Vec<i64>,
}

// [CORE-3] after = 창이 마지막으로 본 rev. 새 줄과 바뀐 줄(터널 결과·크기)을 함께 돌려준다(K6)
#[tauri::command]
// [CORE-5b] 한 번에 최대 500줄·대략 4MiB(N15). 창은 받은 줄의 가장 큰 rev로 이어 받는다(V17)
// [APP-3] filter가 없거나 null이면 전부. 창이 정규화해 보내지만 코어가 다시 검사한다(X17) — 틀리면 고정 문구(입력을 되비추지 않음).
// 형이 틀리면(200.5, 글자 대신 숫자 등) Tauri가 거절한다. 새 명령이 아니라 인자라 명령 목록·권한은 그대로(V1)
fn flows_since(after: u64, filter: Option<FilterArgs>, st: tauri::State<'_, AppState>) -> Result<Vec<Flow>, String> {
    let f = match filter {
        None => Filter::default(),
        Some(a) => {
            let ms: Vec<&str> = a.methods.iter().map(String::as_str).collect();
            Filter::new(&a.host, &ms, &a.statuses).map_err(|_| "필터가 잘못됨".to_string())?
        }
    };
    Ok(st.log.query(&f, after, WINDOW_ROWS, WINDOW_BYTES))
}

// [APP-1] 한 줄의 헤더·본문 상세(X1). 헤더 값·본문은 base64(Z19). 상세가 없으면(멈춘 동안·거절 줄·CONNECT·지운 줄·없는 id) null.
// id가 u64가 아니면 Tauri가 거절한다(X2)
// [APP-2] decode: true면 압축된 본문을 풀어 함께 보낸다(X12 — 1MiB까지). 새 명령 대신 선택 인자라 명령 목록·권한은 그대로(V1).
// bool이 아니면 Tauri가 거절한다. 1초마다 다시 받을 때 매번 풀지 않게 창이 풀어 보기를 누른 뒤에만 true를 보낸다
#[tauri::command]
fn flow_detail(id: u64, decode: Option<bool>, st: tauri::State<'_, AppState>) -> Option<DetailView> {
    let d = st.log.detail(id)?;
    Some(if decode == Some(true) { view_decoded(&d) } else { view(&d) })
}

// [NET-4b] 수집기 상태(D-B1 — main 창만). 고정 문구와 숫자만(B10 — 서버 글자·오류 번호 없음), 인자 없음(B11).
// 줄을 복제하지 않고 수만 센다(B12). 줄 내용은 NET-6
#[tauri::command]
fn collector_state(st: tauri::State<'_, AppState>) -> String {
    st.net.status()
}

// [NET-6] 연결 칸(main 창만 — net6-cases V1·V2). 인자는 정해진 칸 하나(ConnQuery — 모르는 칸 거부, V3·N35),
// 보관 층을 읽기만 한다(수집기로 가는 길 없음). 한 번에 500줄·약 4MiB, 창은 받은 줄의 가장 큰 rev로 이어 받는다(D-V1)
#[tauri::command]
fn conns_since(q: ConnQuery, st: tauri::State<'_, AppState>) -> ConnPage {
    st.net.page(q.after)
}

// 앱 자신의 화면(http://tauri.localhost/…)만 허용한다(R4 — 외부 페이지 이동 차단)
fn own_page(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none()
}

// [WID-3] 위젯 창 틀(wid3-cases, 결정 WJ3 (나)·WJ9·WJ10 (나)·WJ12 (나)·WN1~WN4·WN6 (가)).
// - 늘 위, 앞 창이 되지 않음(focusable(false) = WS_EX_NOACTIVATE — 클릭해도 다른 프로그램의 입력을 빼앗지 않음, WK3). set_focus를 부르지 않는다.
// - 작업 표시줄 단추·테두리 없음, 크기 고정, 위치는 주 모니터 작업 영역 오른쪽 아래(WN3 — 저장하지 않음). 옮기기는 화면의 CSS app-region 띠(WN1 — 권한 없음).
// - 권한은 capabilities/widget.json의 명령 넷(WJ12). 창 이동은 widget.html 안에서만(WN4), 바깥 요청은 main과 같이 막는다(WD3).
// - 닫기 = 숨김(WN2): 작업 표시줄 단추가 없으니 트레이 "위젯 보이기/숨기기"로 되돌린다.
fn open_widget<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<()> {
    let (x, y) = match app.primary_monitor()? {
        Some(m) => {
            let a = m.work_area();
            widget::place(a.position.x, a.position.y, a.size.width, a.size.height, m.scale_factor())
        }
        None => (widget::MARGIN, widget::MARGIN),
    };
    let w = WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("widget.html".into()))
        .title("sumun 위젯")
        .data_directory(webview_dir(app))
        .inner_size(widget::WIDTH, widget::HEIGHT)
        .position(x, y)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .always_on_top(true)
        .focusable(false)
        .focused(false)
        .skip_taskbar(true)
        .on_navigation(|u| widget::widget_page(u.as_str()))
        .build()?;
    crate::app_nav::block_outside_requests(&w)?;
    let hide = w.clone();
    w.on_window_event(move |e| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = e {
            api.prevent_close();
            let _ = hide.hide();
        }
    });
    Ok(())
}

// [PKG-2] main 창을 만들지 못함(같은 웹뷰 데이터 폴더를 다른 인자의 sumun이 쓰는 중 등 — K9): 고정 안내 + 종료 코드 4
fn window_failed() -> ! {
    use std::io::Write as _;
    let _ = std::io::stderr().write_all("sumun: 창을 열지 못했습니다(같은 웹뷰 데이터 폴더를 다른 설정의 sumun이 쓰는 중일 수 있음)\n".as_bytes());
    std::process::exit(4)
}

// [PKG-1] 릴리스 시작 거부(K35): 콘솔이 없으니 고정 글자 안내 창을 보이고, 확인을 누르거나 15초가 지나면 종료 코드 3.
// 환경 변수·레지스트리 값은 되비추지 않는다. 포트·창·트레이·웹뷰는 아직 아무것도 만들지 않은 때다(K34)
fn refuse_release() -> ! {
    // C30: print 매크로 없이 고정 바이트만(guard.rs와 같은 방식)
    {
        use std::io::Write as _;
        let _ = std::io::stderr().write_all("sumun: 원격 디버깅 같은 창 조종 설정이 켜져 있어 시작하지 않습니다\n".as_bytes());
    }
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(15));
        std::process::exit(3);
    });
    #[cfg(windows)]
    // SAFETY: 고정 글자(w!)와 부모 창 없음
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MB_TOPMOST};
        MessageBoxW(
            None,
            windows::core::w!("원격 디버깅·스크립트 디버거·다른 웹뷰 런타임 같은 설정이 켜져 있어 sumun을 시작하지 않습니다.\n\n이 설정이 켜져 있으면 다른 프로그램이 sumun 창에 붙어 기록(쿠키·인증 헤더 포함)을 읽고 버튼을 누를 수 있습니다.\n환경 변수 WEBVIEW2_* 와 WebView2 정책을 확인하세요."),
            windows::core::w!("sumun"),
            MB_OK | MB_ICONWARNING | MB_SETFOREGROUND | MB_TOPMOST,
        );
    }
    std::process::exit(3)
}

pub fn run() {
    // [CORE-2] 패닉 내용(헤더 값이 들 수 있음) 대신 고정 문구만 stderr로(C30)
    guard::install_panic_hook();
    // [PKG-1] 웹뷰를 남이 조종하게 하는 설정(원격 디버깅·스크립트 디버거·런타임 폴더 — 환경 변수와 정책, K1~K7)은
    // 설정·포트·bind·웹뷰보다 먼저 본다(K34). 릴리스는 시작 거부, 디버그는 경고만(W2, D12)
    // [PKG-5] 원래 바이트(var_os)로 읽는다 — 유니코드가 아닌 값은 "없음"이 아니라 읽을 수 없음(위험)으로(PKG 보고서 F1)
    let risk = webview_env::assess(&|k| webview_env::env_value(std::env::var_os(k)), &webview_env::policy_value);
    if !cfg!(debug_assertions) && risk.refuse() {
        refuse_release();
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let log = Arc::new(FlowLog::new());
    // [CORE-4b] 허용 이름 목록은 시작할 때 한 번만 읽는다(A23). 상태에는 고정 문구만(M13)
    let settings = Settings::load(std::env::var_os("LOCALAPPDATA"));
    // [APP-5] 원격 디버깅이 켜져 있으면 경고(X4). [PKG-1] 같은 종류 셋을 함께(디버그 빌드에서만 여기까지 온다)
    let remote_debug = risk.refuse();
    // [PKG-4] 시스템 프록시는 시작 때 한 번 읽는다(읽기만 — D11 (가)). 트레이 "종료"는 그때 다시 읽는다(app_tray)
    let sp = sysproxy::read();
    let mut held = false;
    // 이유 문구에 입력 글자를 넣지 않는다(W10)
    // [WID-2b] 한 번만 실행(포트마다): 포트를 잡으면 신호 이벤트를 만들고, 못 잡았는데 주인이 sumun이면 그 main을 보이게 알리고 여기서 끝난다
    // (Tauri를 띄우기 전 — 창·트레이·웹뷰 없음, WP12). 주인이 sumun이 아니면 지금처럼 이유 창(WR3)
    let mut signal: Option<crate::app_single::Signal> = None;
    // [WID-6] 잡은 포트만 트레이 툴팁에 보인다(결정 15)
    let mut tray_port: Option<u16> = None;
    let state = match port::port_from_args(&args) {
        Err(_) => "꺼짐(포트 값이 잘못됨)".to_string(),
        Ok(p) => match listen::bind_both(p) {
            Ok(bound) => {
                tray_port = Some(p);
                signal = crate::app_single::create_signal(p);
                relay::serve_full(bound, log.clone(), relay::Limits::default(), Net::system(), settings.allow());
                format!("켜짐 127.0.0.1:{p} · {}", settings.status())
            }
            Err(listen::BindError::InvalidPort) => "꺼짐(포트 값이 잘못됨)".to_string(),
            Err(listen::BindError::InUse(_)) => {
                if let Some(code) = crate::app_single::notify_first(p) {
                    std::process::exit(code);
                }
                // [PKG-4] 주인이 sumun이 아닌데(W7은 위에서 끝남) 시스템 프록시가 이 포트를 가리킴 — 남이 요청을 받는 중(K31)
                held = sysproxy::points_to(&sp, p);
                format!("꺼짐(포트 {p}를 다른 프로그램이 쓰고 있음)")
            }
        },
    };

    // [PKG-4] 시스템 프록시가 가리키는 이 PC 포트를 아무도 듣지 않음 — 지난 실행이 경고 없이 끝난 자리(강제 종료·로그오프 — K28·K29).
    // 남이 듣는 포트(다른 sumun·다른 프록시 — W3)와 이번 포트는 아니다
    // [PKG-7] 듣는지는 연결 시도 대신 OS 듣기 표로(127.0.0.1·::1 둘 다, 시간 초과 없음 — F5)
    let stale = sysproxy::stale_port(&sp, tray_port, &|q| {
        let (v4, v6) = crate::app_single::port_owners_sumun(q);
        v4.is_some() || v6.is_some()
    })
    .is_some();
    // [PKG-7] 듣는 프로그램이 sumun이 아니면 가짜 프록시일 수 있다(F4). 다른 sumun(같은 실행 파일)은 경고하지 않는다(W3)
    // 고른 포트는 bind에 실패했어도 빼고 본다 — 그 포트를 남이 쥔 경우는 위의 HELD 경고(K31)가 맡는다(같은 포트 경고 둘을 겹치지 않게)
    let asked = port::port_from_args(&args).ok().or(tray_port);
    let foreign = sysproxy::foreign_port(&sp, asked, &crate::app_single::port_owners_sumun).is_some();

    // [NET-4b] 수집기 클라이언트(D7·D8): 창·트레이보다 먼저 실행 스레드로 띄운다(시작을 늦추지 않음 — B14).
    // 같은 포트 두 번째 실행·릴리스 시작 거부는 위에서 이미 끝났다(L12). 기록 멈춤은 HTTP 기록과 같은 깃발(D-B3)
    let net = {
        let l = log.clone();
        NetLink::new(move || l.paused())
    };
    // 시험 이름은 디버그 빌드에서만 읽는다 — 릴리스에는 환경 변수 이름 글자도 남지 않는다(B6·D-B9)
    #[cfg(debug_assertions)]
    let test_pipe = std::env::var_os(net_client::TEST_PIPE_ENV);
    #[cfg(not(debug_assertions))]
    let test_pipe: Option<std::ffi::OsString> = None;
    let target = net_client::target(cfg!(debug_assertions), test_pipe.as_deref());
    let expected = net_client_win::expected_collector().unwrap_or_default();
    // 종료 때 실행 스레드를 기다리지 않는다(B23) — 프로세스가 끝나면 함께 끝난다
    let _client = net_client_win::spawn(target, expected, Box::new(WinOs), Box::new(net.clone()));

    // [WID-2] 트레이가 같은 기록을 본다(멈춤·건수)
    let tray_log = log.clone();
    let on = state.starts_with("켜짐");
    let result = tauri::Builder::default()
        .manage(AppState { log, state, remote_debug, data_folder: risk.data_folder, held, stale, foreign, net })
        .invoke_handler(tauri::generate_handler![proxy_state, flows_since, set_paused, paused, flow_detail, collector_state, conns_since])
        .setup(move |app| {
            // 두 겹: on_navigation은 창이 바깥 페이지로 바뀌지 않게, block_outside_requests는 요청 머리가 나가지 않게(WID-1 WD1)
            // [WID-3] 위젯은 main 화면을 다 읽은 뒤에 한 번 만든다 — 시험 도구가 첫 창(main)에 붙을 여유(progress "[WID-3] 계획" 추가 실측).
            // 창 만들기는 이벤트 처리기 밖(새 스레드)에서 — 처리기 안에서 창을 만들면 Windows에서 멈출 수 있다 [추측: Tauri 문서]
            let opened = Arc::new(AtomicBool::new(false));
            let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("sumun")
                .data_directory(webview_dir(app))
                .inner_size(900.0, 600.0)
                .on_navigation(own_page)
                .on_page_load(move |w, p| {
                    if p.event() == PageLoadEvent::Finished && !opened.swap(true, Ordering::SeqCst) {
                        let app = w.app_handle().clone();
                        std::thread::spawn(move || {
                            if open_widget(&app).is_err() {
                                // 출력 매크로 대신 고정 바이트만(C30)
                                use std::io::Write;
                                let _ = std::io::stderr().write_all("sumun: 위젯 창을 열지 못해 끝냅니다\n".as_bytes());
                                app.exit(1);
                            }
                        });
                    }
                })
                .build()
                // [PKG-2] Tauri는 setup의 Err를 패닉으로 바꿔 엉뚱한 "연결" 문구가 나간다(K9 — O26) — 여기서 직접 끝낸다
                .unwrap_or_else(|_| window_failed());
            crate::app_nav::block_outside_requests(&main)?;
            // [WID-2] main 닫기 = 트레이로 숨김(WJ6 (나)) — 프록시·기록은 그대로, 트레이가 상태·건수를 보이고 "종료"로 끝낸다(WD22 ②)
            let hide = main.clone();
            main.on_window_event(move |e| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = hide.hide();
                }
            });
            crate::app_tray::install(app, tray_log.clone(), on, tray_port)?;
            // [WID-2b] 같은 포트 두 번째 실행의 신호를 기다린다(main 보이기만 — WR5)
            if let Some(sig) = signal {
                crate::app_single::watch_signal(sig, app.handle().clone());
            }
            Ok(())
        })
        .run(tauri::generate_context!());
    // [PKG-2] 창을 못 열면 패닉(엉뚱한 "연결" 문구 — K9) 대신 고정 안내 + 종료 코드 4. 같은 웹뷰 폴더를 다른 인자의 sumun이 쓰는 중이면 여기로 온다
    if result.is_err() {
        use std::io::Write as _;
        let _ = std::io::stderr().write_all("sumun: 창을 열지 못했습니다(같은 웹뷰 데이터 폴더를 다른 설정의 sumun이 쓰는 중일 수 있음)\n".as_bytes());
        std::process::exit(4);
    }
}
