//! [CORE-4b] 리바인딩 허용 이름 목록(결정 L5·L6, 세부 M1~M16, 사례 core4b-cases.md).
//! - 파일: `%LOCALAPPDATA%\sumun\settings.json` = `{"allow": ["myapp.test", "*.nip.io"]}`. 앱이 시작할 때 한 번만 읽고, 쓰지 않는다(A23·A24).
//! - 경로(M8): 환경 변수 `LOCALAPPDATA`가 드라이브 문자로 시작하는 절대 경로(`C:\…`)일 때만. 빈 값·상대·UNC·`\\.\`·`\\?\`는
//!   열지 않고 "읽지 못함" — 파이프는 읽기가 영원히 멈추고, 네트워크 공유는 바깥으로 나간다(A16).
//! - 읽기(M9·M10·M11): 64KiB + 1바이트까지만 읽어 넘으면 "읽지 못함". 맨 앞 UTF-8 BOM은 뗀다. 모르는 키는 무시, 같은 키 두 번은 깨진 파일.
//! - 항목(M3·M4·M5): 요청 쪽 `dest::parse_host`와 같은 규칙으로 정규화해 보통 이름이어야 한다(소문자·끝 점 하나 뗌·ASCII·빈 라벨 없음·
//!   숫자 모양 아님·localhost 아님·IP 아님, 253자 이하). `*.`는 맨 앞 하나만. 틀린 항목이 하나라도 있으면 파일 전체가 "읽지 못함".
//! - 맞춤(M1·M2): 정확한 이름은 그 이름만, `*.x`는 `x` 아래 이름(몇 단계든)만 — `x` 자신은 아니다.
//! - [APP-6] 선택 키 `crossSiteAllow` = 다른 사이트에서 내부 주소로 보내도 막지 않을 정확한 출처 목록(`"https://www.figma.com"` —
//!   스킴·호스트·포트, 경로·와일드카드 없음, Q6). 틀린 항목이면 파일 전체 "읽지 못함". 출처가 있으면 상태에 ` · 허용 출처 n개`.
//! - 상태(M12·M13): 고정 문구만. 경로·이름·파일 내용·오류 문구(serde 오류에는 파일 값이 든다)는 넣지 않는다.
use std::ffi::OsString;
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::PathBuf;

use serde::Deserialize;

use super::dest::{parse_host, Host};
use super::origin::exact_origin_key;

/// 설정 파일 크기 상한(M9)
pub const MAX_BYTES: u64 = 64 * 1024;
const MAX_NAME: usize = 253;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Allow {
    exact: Vec<String>,
    /// `*.x`의 `x`
    suffix: Vec<String>,
    /// [APP-6] 다른 사이트에서 내부 주소로 보내도 막지 않을 출처(`scheme://host:port`, Q6)
    origins: Vec<String>,
}

// 모르는 키는 무시(serde 기본), 같은 키 두 번·allow 없음·타입이 틀림은 오류
// [APP-6] crossSiteAllow는 선택 키 — 정확한 출처만(와일드카드·경로·스킴 없음은 틀린 항목, V14)
#[derive(Deserialize)]
struct File {
    allow: Vec<String>,
    #[serde(rename = "crossSiteAllow", default)]
    cross_site_allow: Vec<String>,
}

// 항목 하나 → (접미 패턴인가, 정규화한 이름)
fn entry(e: &str) -> Option<(bool, String)> {
    let (suffix, rest) = match e.strip_prefix("*.") {
        Some(r) => (true, r),
        None => (false, e),
    };
    match parse_host(rest)? {
        Host::Name(n) if n.len() <= MAX_NAME => Some((suffix, n)),
        _ => None,
    }
}

impl Allow {
    /// 파일 바이트 → 목록. 깨졌거나 틀린 항목이 하나라도 있으면 Err.
    pub fn parse(bytes: &[u8]) -> Result<Allow, ()> {
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
        let text = std::str::from_utf8(bytes).map_err(|_| ())?;
        let file: File = serde_json::from_str(text).map_err(|_| ())?;
        let mut out = Allow::default();
        for e in &file.allow {
            let (suffix, name) = entry(e).ok_or(())?;
            let list = if suffix { &mut out.suffix } else { &mut out.exact };
            if !list.contains(&name) {
                list.push(name);
            }
        }
        for e in &file.cross_site_allow {
            let key = exact_origin_key(e).ok_or(())?;
            if !out.origins.contains(&key) {
                out.origins.push(key);
            }
        }
        Ok(out)
    }

    /// `name`은 `dest::parse_host`가 정규화한 이름(소문자, 끝 점 없음).
    pub fn matches(&self, name: &str) -> bool {
        self.exact.iter().any(|e| e == name)
            || self.suffix.iter().any(|s| name.len() > s.len() + 1 && name.ends_with(s.as_str()) && name.as_bytes()[name.len() - s.len() - 1] == b'.')
    }

    /// [APP-6] `key`는 `origin::origin_key`로 정규화한 출처
    pub fn allows_origin(&self, key: &str) -> bool {
        self.origins.iter().any(|o| o == key)
    }

    /// [APP-6] 허용 출처 수
    pub fn origin_count(&self) -> usize {
        self.origins.len()
    }

    pub fn len(&self) -> usize {
        self.exact.len() + self.suffix.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Settings {
    /// 파일(또는 sumun 폴더)이 없음 — 정상, 허용 이름 없음
    Missing,
    Loaded(Allow),
    /// 경로가 이상하거나 읽기·해석 실패 — 막는 쪽(빈 목록)
    Unreadable,
}

// 드라이브 문자로 시작하는 절대 경로만(M8)
#[cfg(windows)]
fn usable_base(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\'
}

// [추측] Mac은 MAC 단계에서 다시 정한다
#[cfg(not(windows))]
fn usable_base(s: &str) -> bool {
    s.starts_with('/') && !s.starts_with("//")
}

/// [PKG-2] sumun 데이터 폴더 `<LOCALAPPDATA>\sumun`(M8을 통과한 기준만). 설정(settings.json)과 웹뷰 폴더(`webview`)가
/// 이 하나를 기준으로 삼는다 — 두 기준이 갈라지지 않게(K36). 기준이 이상하면 None.
pub fn sumun_dir(localappdata: Option<&OsString>) -> Option<PathBuf> {
    let base = localappdata?.to_str()?;
    usable_base(base).then(|| PathBuf::from(base).join("sumun"))
}

impl Settings {
    /// `localappdata` = 환경 변수 LOCALAPPDATA 값. 파일을 읽기만 한다.
    pub fn load(localappdata: Option<OsString>) -> Settings {
        // [PKG-2] 웹뷰 폴더와 같은 기준(sumun_dir)
        let Some(dir) = sumun_dir(localappdata.as_ref()) else {
            return Settings::Unreadable;
        };
        let path = dir.join("settings.json");
        match fs::metadata(&path) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Settings::Missing,
            Err(_) => return Settings::Unreadable,
            Ok(m) if !m.is_file() => return Settings::Unreadable,
            Ok(_) => {}
        }
        let mut bytes = Vec::new();
        let read = fs::File::open(&path).and_then(|f| f.take(MAX_BYTES + 1).read_to_end(&mut bytes));
        if read.is_err() || bytes.len() as u64 > MAX_BYTES {
            return Settings::Unreadable;
        }
        match Allow::parse(&bytes) {
            Ok(a) => Settings::Loaded(a),
            Err(()) => Settings::Unreadable,
        }
    }

    /// 판정에 쓸 목록(없음·읽지 못함이면 빈 목록 — 막는 쪽, L6)
    pub fn allow(&self) -> Allow {
        match self {
            Settings::Loaded(a) => a.clone(),
            _ => Allow::default(),
        }
    }

    /// 창 상태 글자 뒤에 붙일 고정 문구(M12·M13)
    pub fn status(&self) -> String {
        match self {
            Settings::Missing => "허용 이름 없음".to_string(),
            Settings::Loaded(a) if a.origin_count() > 0 => format!("허용 이름 {}개 · 허용 출처 {}개", a.len(), a.origin_count()),
            Settings::Loaded(a) => format!("허용 이름 {}개", a.len()),
            Settings::Unreadable => "설정을 읽지 못함".to_string(),
        }
    }
}
