//! [APP-5] 웹뷰 환경 판정(X4, 결정 Z1): 원격 디버깅이 켜졌는가.
//! 켜져 있으면 다른 프로그램이 인증 없이 창에 붙어 기록을 읽고 버튼을 누를 수 있다 [확인됨: app-cases.md run.mjs cdp].
//! [PKG-1] 웹뷰를 남이 조종하게 하는 설정 셋(docs/ai/pkg-cases.md K1~K7, D4): 원격 디버깅(환경 변수·정책 인자),
//! 스크립트 디버거(환경 변수), 다른 런타임 폴더(환경 변수·정책). 릴리스는 셋 중 하나라도 있으면 시작을 거부하고(app.rs),
//! 디버그는 경고만(W2). 판정만 한다. 값(포트 번호·경로)은 화면에 내보내지 않는다.

/// [WID-3] 원격 디버깅 고정 경고(값을 되비추지 않는다). main은 `proxy_state` 글자 끝에 붙이고, 위젯(ui/widget-frame.js)은
/// 이 글자를 찾아 별도 요소로 보인다(wid3-cases WK6, 결정 WN6 (가)) — 바꾸면 위젯 스크립트도 함께 바꾼다(test/wid/wid3-static.test.ts가 묶음).
/// [PKG-1] 디버그 빌드에서 스크립트 디버거·런타임 폴더도 이 경고를 쓴다(같은 종류 — 창을 남이 조종할 수 있음).
pub const WARNING: &str = "⚠ 원격 디버깅이 켜져 있음(다른 프로그램이 기록을 읽고 버튼을 누를 수 있음)";

/// [PKG-5] 읽을 수 없는 설정 값의 표식(PKG 보고서 F1·F8). 유니코드가 아닌 환경 변수 값, 너무 커서 못 읽은 정책 값은
/// 검사할 수 없으므로 "있음"이고, 브라우저 인자라면 원격 디버깅으로 본다(릴리스 거부). 값은 되비추지 않는다
pub const UNREADABLE: &str = "�sumun:읽을 수 없는 값";

/// [PKG-5] 환경 변수 값(원래 바이트) → 판정에 넘길 글자. 유니코드면 그대로, 아니면 `UNREADABLE`(웹뷰는 그 값을 그대로 쓴다 — F1)
pub fn env_value(v: Option<std::ffi::OsString>) -> Option<String> {
    v.map(|o| o.into_string().unwrap_or_else(|_| UNREADABLE.to_string()))
}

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
        // [PKG-5] 읽을 수 없는 인자 값은 검사할 수 없으니 원격 디버깅으로 본다(F1·F8)
        remote_debug: env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some_and(|v| v.contains(UNREADABLE) || remote_debugging(&v))
            || pol("AdditionalBrowserArguments").iter().any(|v| v.contains(UNREADABLE) || remote_debugging(v)),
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

/// [PKG-1] 정책 `HKLM|HKCU\SOFTWARE\Policies\Microsoft\Edge\WebView2\<key>`의 값 `<name>`(REG_SZ·REG_EXPAND_SZ). 읽기만 한다.
/// [PKG-5] HKLM·HKCU × 64·32비트 보기에서 찾은 값을 **모두** 공백으로 이어 돌려준다 — 한 곳의 무해한 값이 다른 곳의 값을 가리지 않게(F8).
/// 값마다 크기를 먼저 묻고, 1MiB를 넘거나 크기는 알았는데 읽지 못하면 `UNREADABLE`. 어디에도 없으면 None(W8 — 일반 PC는 정책이 없다)
#[cfg(windows)]
pub fn policy_value(key: &str, name: &str) -> Option<String> {
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ, RRF_SUBKEY_WOW6432KEY, RRF_SUBKEY_WOW6464KEY,
    };
    const MAX: u32 = 1024 * 1024;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let sub = wide(&["SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\", key].concat());
    let val = wide(name);
    let mut found: Vec<String> = Vec::new();
    for root in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        for view in [RRF_SUBKEY_WOW6464KEY, RRF_SUBKEY_WOW6432KEY] {
            let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | view;
            let mut size: u32 = 0;
            // SAFETY: 문자열은 NUL로 끝나고, 크기만 묻는다(버퍼 없음)
            let r = unsafe { RegGetValueW(root, sub.as_ptr(), val.as_ptr(), flags, std::ptr::null_mut(), std::ptr::null_mut(), &mut size) };
            if r != 0 {
                continue; // 키·값 없음(또는 다른 형)
            }
            if size > MAX {
                found.push(UNREADABLE.to_string());
                continue;
            }
            let mut buf = vec![0u16; size as usize / 2 + 2];
            let mut len = (buf.len() * 2) as u32;
            // SAFETY: 버퍼와 길이는 위에서 만든 것
            let r = unsafe { RegGetValueW(root, sub.as_ptr(), val.as_ptr(), flags, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len) };
            if r != 0 {
                found.push(UNREADABLE.to_string()); // 크기를 물은 사이에 바뀜·커짐 — 검사할 수 없음
                continue;
            }
            let n = (len as usize / 2).min(buf.len());
            // 정책 값도 짝 없는 서로게이트를 담을 수 있다 — 바꿔 읽지 않고(lossy) 읽을 수 없음으로(F1과 같은 길)
            match String::from_utf16(&buf[..n]) {
                Ok(s) => {
                    let s = s.trim_end_matches('\0').to_string();
                    if !s.trim().is_empty() {
                        found.push(s);
                    }
                }
                Err(_) => found.push(UNREADABLE.to_string()),
            }
        }
    }
    (!found.is_empty()).then(|| found.join(" "))
}

#[cfg(not(windows))]
pub fn policy_value(_key: &str, _name: &str) -> Option<String> {
    None
}
