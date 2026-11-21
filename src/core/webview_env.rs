//! [APP-5] 웹뷰 환경 판정(X4, 결정 Z1): 원격 디버깅이 켜졌는가.
//! 켜져 있으면 다른 프로그램이 인증 없이 창에 붙어 기록을 읽고 버튼을 누를 수 있다 [확인됨: app-cases.md run.mjs cdp].
//! [PKG-1] 웹뷰를 남이 조종하게 하는 설정 셋(docs/ai/pkg-cases.md K1~K7, D4): 원격 디버깅(환경 변수·정책 인자),
//! 스크립트 디버거(환경 변수), 다른 런타임 폴더(환경 변수·정책). 릴리스는 셋 중 하나라도 있으면 시작을 거부하고(app.rs),
//! 디버그는 경고만(W2). 판정만 한다. 값(포트 번호·경로)은 화면에 내보내지 않는다.

/// [WID-3] 원격 디버깅 고정 경고(값을 되비추지 않는다). main은 `proxy_state` 글자 끝에 붙이고, 위젯(ui/widget-frame.js)은
/// 이 글자를 찾아 별도 요소로 보인다(wid3-cases WK6, 결정 WN6 (가)) — 바꾸면 위젯 스크립트도 함께 바꾼다(test/wid/wid3-static.test.ts가 묶음).
/// [PKG-1] 디버그 빌드에서 스크립트 디버거·런타임 폴더도 이 경고를 쓴다(같은 종류 — 창을 남이 조종할 수 있음).
pub const WARNING: &str = "⚠ 원격 디버깅이 켜져 있음(다른 프로그램이 기록을 읽고 버튼을 누를 수 있음)";

/// [PKG-1] 정책 값 이름: 실행 파일 이름, 모든 프로그램(`*`), 앱 ID(AUMID — Tauri identifier로 [추측])
pub const POLICY_NAMES: [&str; 3] = ["sumun.exe", "*", "dev.sumun.app"];

/// [PKG-1] 웹뷰를 남이 조종하게 하는 설정
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Assessment {
    pub remote_debug: bool,
    pub script_debugger: bool,
    pub browser_folder: bool,
    /// [PKG-2] 웹뷰 데이터 폴더를 따로 지정함(환경 변수·정책 — K8). 경고만, `refuse()`에 넣지 않는다(D4)
    pub data_folder: bool,
}

/// [PKG-2] 웹뷰 폴더 지정 고정 경고(경로는 되비추지 않는다). main `proxy_state` 끝에 붙는다
pub const DATA_WARNING: &str = "⚠ 웹뷰 데이터 폴더가 따로 지정됨(화면 저장소가 sumun 폴더 밖에 생길 수 있음)";

/// [PKG-2] 웹뷰 폴더 `<LOCALAPPDATA>\sumun\webview` — 설정과 같은 기준(allow::sumun_dir, F5·K36). 기준이 이상하면 None(Tauri 기본)
pub fn data_dir(localappdata: Option<&std::ffi::OsString>) -> Option<std::path::PathBuf> {
    crate::core::allow::sumun_dir(localappdata).map(|d| d.join("webview"))
}

impl Assessment {
    /// 릴리스 시작 거부(디버그는 경고)
    pub fn refuse(&self) -> bool {
        self.remote_debug || self.script_debugger || self.browser_folder
    }
}

/// [PKG-1] env = 환경 변수 이름 → 값, policy = (정책 키, 값 이름) → 값. 빈 값(공백만)은 없음으로 본다.
pub fn assess(env: &dyn Fn(&str) -> Option<String>, policy: &dyn Fn(&str, &str) -> Option<String>) -> Assessment {
    let set = |v: Option<String>| v.is_some_and(|s| !s.trim().is_empty());
    let pol = |key: &str| POLICY_NAMES.iter().filter_map(|n| policy(key, n)).filter(|s| !s.trim().is_empty()).collect::<Vec<_>>();
    Assessment {
        remote_debug: env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some_and(|v| remote_debugging(&v))
            || pol("AdditionalBrowserArguments").iter().any(|v| remote_debugging(v)),
        script_debugger: set(env("WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER")) || set(env("WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER")),
        browser_folder: set(env("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER")) || !pol("BrowserExecutableFolder").is_empty(),
        data_folder: set(env("WEBVIEW2_USER_DATA_FOLDER")) || !pol("UserDataFolder").is_empty(),
    }
}

/// 원격 디버깅 인자가 있는가. 따옴표를 지우고 공백으로 나눈 조각이 Chromium 스위치 접두사(`--`·`-`·`/`, K4)로 시작하고,
/// 대소문자를 무시한 이름이 `remote-debugging-port`·`remote-debugging-pipe`(그대로 또는 `=값`)이면 참.
/// 접두사 없는 조각과 `remote-debugging-address`만으로는 거짓(열리지 않음).
pub fn remote_debugging(args: &str) -> bool {
    let cleaned: String = args.chars().filter(|c| *c != '"' && *c != '\'').collect();
    cleaned.split_whitespace().any(|t| {
        let rest = if let Some(r) = t.strip_prefix('/') {
            r
        } else if t.starts_with('-') {
            t.trim_start_matches('-')
        } else {
            return false;
        };
        let n = rest.to_ascii_lowercase();
        ["remote-debugging-port", "remote-debugging-pipe"].iter().any(|k| n == *k || n.strip_prefix(k).is_some_and(|x| x.starts_with('=')))
    })
}

/// [PKG-1] 정책 `HKLM|HKCU\SOFTWARE\Policies\Microsoft\Edge\WebView2\<key>`의 값 `<name>`(REG_SZ·REG_EXPAND_SZ).
/// 64비트·32비트 보기 둘 다 본다. 키·값이 없으면 None(W8 — 일반 PC는 정책이 없다). 읽기만 한다.
#[cfg(windows)]
pub fn policy_value(key: &str, name: &str) -> Option<String> {
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ, RRF_SUBKEY_WOW6432KEY, RRF_SUBKEY_WOW6464KEY,
    };
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let sub = wide(&["SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\", key].concat());
    let val = wide(name);
    for root in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        for view in [RRF_SUBKEY_WOW6464KEY, RRF_SUBKEY_WOW6432KEY] {
            let mut buf = vec![0u16; 32768];
            let mut len = (buf.len() * 2) as u32;
            // SAFETY: 버퍼와 길이는 위에서 만든 것, 문자열은 NUL로 끝난다
            let r = unsafe {
                RegGetValueW(root, sub.as_ptr(), val.as_ptr(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | view, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len)
            };
            if r == 0 {
                let n = (len as usize / 2).min(buf.len());
                let s = String::from_utf16_lossy(&buf[..n]).trim_end_matches('\0').to_string();
                if !s.trim().is_empty() {
                    return Some(s);
                }
            }
        }
    }
    None
}

#[cfg(not(windows))]
pub fn policy_value(_key: &str, _name: &str) -> Option<String> {
    None
}
