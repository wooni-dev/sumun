//! [WID-2b] 한 번만 실행 — 포트마다(wid2b-cases, 결정 WR1~WR7 (가)). 판정 규칙은 `sumun::core::single`, 여기는 Windows 호출만.
//! - 첫 번째: 포트를 잡은 직후 내용 없는 이름 있는 이벤트를 만들고(`create_signal`), 창이 생기면 신호를 기다린다(`watch_signal`).
//!   이름을 남이 먼저 잡았거나 다른 종류로 잡아 만들 수 없어도 그대로 실행한다 — 이름으로 시작을 거부하지 않는다(WP3).
//!   신호를 받으면 main만 보이고(WR5) 보통 앞 창 요청만 한다. tao의 앞 창 강제(권한이 없으면 가짜 Alt 입력)는 쓰지 않는다(WP1·WR7).
//!   이벤트는 내용이 없어 읽을 데이터가 없다(WP2). 기록·멈춤·위젯·화면 문서는 건드리지 않는다(WP11).
//! - 두 번째(`notify_first`): 포트를 못 잡았을 때 127.0.0.1:P·[::1]:P의 주인 PID를 OS 표에서 얻어, 그 PID의 실행 파일이 자기와 같을 때만
//!   (WR1 — 이름이 아니라 포트 주인으로, WP4·WP15) 첫 번째에 앞 창 권한을 넘기고(AllowSetForegroundWindow) 신호한 뒤 끝난다.
//!   Tauri를 띄우기 전이라 창·트레이·웹뷰를 만들지 않는다(WP12). 신호를 못 보내면 고정 문구와 종료 코드 2(WR4).
//!   주인이 sumun이 아니면 None — 부르는 쪽이 지금처럼 "다른 프로그램이 쓰고 있음" 창을 보인다(WR3).
//! - 파일·레지스트리에 아무것도 남기지 않는다(WP14 — 강제 종료 뒤에도 "실행 중"이 남지 않음). stderr에는 고정 바이트만(WP16).
use std::time::{Duration, Instant};

use sumun::core::single::{first_pid, same_exe, signal_name};
use tauri::{AppHandle, Manager, Runtime};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::NetworkManagement::IpHelper::{GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER};
use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
use windows_sys::Win32::System::Threading::{
    CreateEventW, OpenEventW, OpenProcess, QueryFullProcessImageNameW, SetEvent, WaitForSingleObject, EVENT_MODIFY_STATE, INFINITE, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION,
};

/// 첫 번째가 쥔 신호 이벤트(핸들 값). 프로세스가 끝나면 OS가 닫는다
pub struct Signal(usize);

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 첫 번째: 포트 P의 신호 이벤트를 만든다(기본 보안 — 현재 사용자, 자동 리셋). 만들 수 없으면 None(신호 없이 실행)
pub fn create_signal(port: u16) -> Option<Signal> {
    let name = wide(&signal_name(port));
    // SAFETY: 이름은 NUL로 끝나는 UTF-16, 보안 속성은 null(기본)
    let h = unsafe { CreateEventW(std::ptr::null(), 0, 0, name.as_ptr()) };
    if h.is_null() { None } else { Some(Signal(h as usize)) }
}

/// 첫 번째: 신호마다 main을 보인다(main 스레드에서). 위젯·기록·멈춤은 그대로
pub fn watch_signal<R: Runtime>(sig: Signal, app: AppHandle<R>) {
    std::thread::spawn(move || loop {
        // SAFETY: create_signal이 만든 살아 있는 이벤트 핸들(닫지 않음)
        let r = unsafe { WaitForSingleObject(sig.0 as HANDLE, INFINITE) };
        if r != WAIT_OBJECT_0 {
            return;
        }
        let a = app.clone();
        let _ = app.run_on_main_thread(move || show_main_quietly(&a));
    });
}

/// main 보이기 + 보통 앞 창 요청(권한이 없으면 Windows가 거절한다 — 가짜 입력으로 우회하지 않음)
fn show_main_quietly<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        if let Ok(h) = w.hwnd() {
            // SAFETY: 이 앱이 만든 살아 있는 창의 핸들. 앞 창 요청만 한다
            let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(h) };
        }
    }
}

/// 두 번째: 포트 P를 sumun(같은 실행 파일)이 쥐고 있으면 그 main을 보이게 알리고 끝낼 종료 코드. 남이 쥐었으면 None
pub fn notify_first(port: u16) -> Option<i32> {
    let me = std::env::current_exe().ok()?.to_string_lossy().into_owned();
    let is_sumun = |pid: u32| pid != std::process::id() && exe_of(pid).is_some_and(|p| same_exe(&p, &me));
    // 주인 찾기: 첫 번째가 막 두 주소를 잡는 중이면 한쪽이 비어 있을 수 있다(WP9) — 2초까지 다시 본다
    let start = Instant::now();
    let pid = loop {
        let (v4, v6) = owners(port);
        if let Some(pid) = first_pid(v4, v6, is_sumun) {
            break pid;
        }
        if (v4.is_some() && v6.is_some()) || start.elapsed() > Duration::from_secs(2) {
            return None;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    // 신호 보내기: 첫 번째가 이벤트를 막 만드는 중일 수 있다 — 5초까지 다시(WR4)
    let name = wide(&signal_name(port));
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(5) {
        // SAFETY: 이름은 NUL로 끝나는 UTF-16. 신호 권한만 요청
        let h = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr()) };
        if !h.is_null() {
            // 사용자가 막 켠 이 프로세스의 앞 창 권한을 첫 번째에 넘긴다(WR7) — 첫 번째가 가짜 입력 없이 앞으로 올 수 있게
            // SAFETY: PID만 넘긴다
            let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(pid) };
            // SAFETY: 방금 연 이벤트 핸들
            let ok = unsafe { SetEvent(h) } != 0;
            unsafe { CloseHandle(h) };
            if ok {
                return Some(0);
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    use std::io::Write;
    let _ = std::io::stderr().write_all("sumun: 이미 실행 중인 sumun에 알리지 못했습니다\n".as_bytes());
    Some(2)
}

/// [PKG-7] 127.0.0.1:P·[::1]:P의 주인이 sumun(같은 실행 파일)인가 — 시스템 프록시가 가리키는 다른 포트 확인용(PKG 보고서 F4·F5).
/// None = 그 주소를 듣는 프로그램 없음, 실행 파일을 열 수 없는 주인(다른 사용자의 프로세스 등)은 Some(false). 연결은 하지 않는다(OS 표만)
pub fn port_owners_sumun(port: u16) -> (Option<bool>, Option<bool>) {
    let me = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let is_sumun = |pid: u32| exe_of(pid).is_some_and(|p| same_exe(&p, &me));
    let (v4, v6) = owners(port);
    (v4.map(is_sumun), v6.map(is_sumun))
}

/// 127.0.0.1:P와 [::1]:P를 듣는 PID(OS 표 — GetExtendedTcpTable, 관리자 권한 없이 읽힘)
fn owners(port: u16) -> (Option<u32>, Option<u32>) {
    let want = port.to_be() as u32;
    let v4 = table::<MIB_TCPROW_OWNER_PID>(AF_INET as u32)
        .into_iter()
        .find(|r| r.dwLocalAddr.to_ne_bytes() == [127, 0, 0, 1] && (r.dwLocalPort & 0xffff) == want)
        .map(|r| r.dwOwningPid);
    let v6 = table::<MIB_TCP6ROW_OWNER_PID>(AF_INET6 as u32)
        .into_iter()
        .find(|r| r.ucLocalAddr == std::net::Ipv6Addr::LOCALHOST.octets() && (r.dwLocalPort & 0xffff) == want)
        .map(|r| r.dwOwningPid);
    (v4, v6)
}

/// 듣기 표의 줄들(표 머리 = 줄 수 u32, 그 뒤 줄 배열 — 정렬은 줄 구조체 정렬을 따름)
fn table<T: Copy>(af: u32) -> Vec<T> {
    let mut size = 0u32;
    // SAFETY: 크기만 묻는다(버퍼 null)
    unsafe { GetExtendedTcpTable(std::ptr::null_mut(), &mut size, 0, af, TCP_TABLE_OWNER_PID_LISTENER, 0) };
    for _ in 0..4 {
        let words = (size as usize).div_ceil(8) + 1;
        let mut buf = vec![0u64; words];
        let mut got = (words * 8) as u32;
        // SAFETY: buf는 got 바이트, 8바이트 정렬
        let r = unsafe { GetExtendedTcpTable(buf.as_mut_ptr().cast(), &mut got, 0, af, TCP_TABLE_OWNER_PID_LISTENER, 0) };
        if r == 0 {
            let base = buf.as_ptr().cast::<u8>();
            // SAFETY: 표 머리의 줄 수, 그 뒤 줄 배열(머리 크기는 줄 정렬까지 채움)
            let n = unsafe { *(base as *const u32) } as usize;
            let off = std::mem::align_of::<T>().max(4);
            let max = (words * 8).saturating_sub(off) / std::mem::size_of::<T>();
            let rows = unsafe { std::slice::from_raw_parts(base.add(off) as *const T, n.min(max)) };
            return rows.to_vec();
        }
        size = got;
    }
    Vec::new()
}

/// PID의 실행 파일 전체 경로(열 수 없으면 None — 다른 사용자의 프로세스 등)
fn exe_of(pid: u32) -> Option<String> {
    // SAFETY: 조회 권한만 요청
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return None;
    }
    let mut buf = vec![0u16; 1024];
    let mut len = buf.len() as u32;
    // SAFETY: buf는 len개 u16
    let ok = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) } != 0;
    unsafe { CloseHandle(h) };
    ok.then(|| String::from_utf16_lossy(&buf[..len as usize]))
}
