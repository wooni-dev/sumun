//! [PKG-4] Windows 시스템 프록시 판정(docs/ai/pkg-cases.md K17~K32, W3~W6, 결정 D7~D9·D11).
//! 시스템 프록시가 sumun 포트를 가리킨 채 sumun이 꺼지면 브라우저 등이 끊기고, 그 포트를 다른 프로그램이 먼저 잡으면
//! 그 프로그램이 요청(쿠키·인증 포함)을 받는다(가짜 프록시). sumun은 설정을 **읽기만** 하고 바꾸지 않는다(D11 (가)).
//! - 읽는 곳(D7): Internet Settings 값 ProxyEnable·ProxyServer·AutoConfigURL, Connections\DefaultConnectionSettings 이진 값,
//!   정책 ProxySettingsPerUser=0이면 HKLM(K24), WinHTTP(HKLM Connections\WinHttpSettings — K26).
//!   VPN·연결별 이진 값(K23)·환경 변수 프록시(K27)는 범위 밖.
//! - PAC는 주소의 호스트·포트만 본다. 내용은 받지 않는다(D8). ProxyOverride는 보지 않는다(K25·D9).
//! - 경고 글자는 고정 상수 — 설정 값(서버 문자열·주소)을 되비추지 않는다.
//! - 시험 입력: 디버그 빌드에서만 환경 변수 SUMUN_TEST_SYSPROXY(JSON 파일 경로). 있으면 레지스트리를 읽지 않는다(PKG-T 계약).

/// 시작 때: 이 포트를 다른 프로그램이 쓰는데 시스템 프록시가 그 포트를 가리킴(K31)
pub const HELD_WARNING: &str = "⚠ 시스템 프록시가 이 포트를 가리키는데 다른 프로그램이 이 포트를 쓰고 있음(브라우저 요청이 그 프로그램으로 감)";
/// 시작 때: 시스템 프록시가 아무도 받지 않는 이 PC 포트를 가리킴(지난 실행이 경고 없이 끝남 — K28·K29)
pub const STALE_WARNING: &str = "⚠ 시스템 프록시가 아무도 받지 않는 이 PC 포트를 가리킴(지난 sumun이 비정상 종료됐을 수 있음 — Windows 프록시 설정을 확인)";
/// 트레이 "종료" 확인 창(K17) — 예/아니오
pub const EXIT_WARNING: &str = "Windows 시스템 프록시가 이 sumun 포트를 가리키고 있습니다.\n\nsumun을 끄면 시스템 프록시를 쓰는 프로그램(브라우저 등)의 연결이 끊기고, 그 사이 다른 프로그램이 이 포트를 차지하면 요청(쿠키·인증 포함)을 받을 수 있습니다.\n먼저 설정 > 네트워크 및 인터넷 > 프록시에서 끄는 것을 권합니다.\n\n그래도 종료할까요?";

/// Connections 이진 값 하나(DefaultConnectionSettings·WinHttpSettings). flags: 0x1 직접, 0x2 프록시, 0x4 PAC 주소, 0x8 자동 감지
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Conn {
    pub flags: u32,
    pub proxy: String,
    pub pac: String,
}

/// 읽은 시스템 프록시 설정(한 하이브 + WinHTTP)
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SysProxy {
    /// ProxyEnable == 1
    pub enable: bool,
    /// ProxyServer
    pub server: String,
    /// AutoConfigURL
    pub pac: String,
    /// Connections\DefaultConnectionSettings
    pub conn: Option<Conn>,
    /// HKLM Connections\WinHttpSettings
    pub winhttp: Option<Conn>,
}

/// ProxyServer 문자열 → (호스트, 포트) 목록. "a:1" 또는 "http=a:1;https=b:2;socks=c:3".
/// 이름 없는 항목과 http·https·socks·socks4·socks5만(ftp 등은 브라우저 HTTP(S)에 쓰이지 않음). 포트가 없으면 80. 어떤 입력에도 패닉하지 않는다
/// [PKG-7] 항목은 `;`뿐 아니라 공백으로도 나눈다(`http=a:1 https=b:2` — F6). socks 계열이고 포트가 없으면 1080(F6)
pub fn parse_list(s: &str) -> Vec<(String, u16)> {
    let mut out = Vec::new();
    for item in s.split(|c: char| c == ';' || c == ',' || c.is_whitespace()) {
        let item = item.trim();
        if item.is_empty() {
            continue;
        }
        let (scheme, rest) = match item.split_once('=') {
            Some((k, v)) => (k.trim().to_ascii_lowercase(), v),
            None => (String::new(), item),
        };
        if !["", "http", "https", "socks", "socks4", "socks5"].contains(&scheme.as_str()) {
            continue;
        }
        let default_port = if scheme.starts_with("socks") { 1080 } else { 80 };
        if let Some(hp) = host_port(rest, default_port) {
            out.push(hp);
        }
    }
    out
}

// "호스트[:포트]" 하나(앞의 scheme:// 와 끝 '/' 하나는 뗀다). 경로·사용자 정보가 섞이면 None.
// [PKG-7] socks…:// 앞머리면 포트 기본값 1080
fn host_port(tok: &str, default_port: u16) -> Option<(String, u16)> {
    let mut t = tok.trim();
    if t.is_empty() {
        return None;
    }
    let mut default_port = default_port;
    for p in ["http://", "https://", "socks://", "socks4://", "socks5://"] {
        if t.len() >= p.len() && t[..p.len()].eq_ignore_ascii_case(p) {
            t = &t[p.len()..];
            if p.starts_with("socks") {
                default_port = 1080;
            }
            break;
        }
    }
    let t = t.strip_suffix('/').unwrap_or(t);
    authority(t, default_port)
}

// "호스트[:포트]" / "[v6][:포트]"
fn authority(t: &str, default_port: u16) -> Option<(String, u16)> {
    if t.is_empty() || t.chars().any(|c| matches!(c, '/' | '?' | '#' | '@' | '\\') || c.is_whitespace()) {
        return None;
    }
    let (host, port) = if let Some(r) = t.strip_prefix('[') {
        let (h, after) = r.split_once(']')?;
        match after {
            "" => (h, None),
            a => (h, Some(a.strip_prefix(':')?)),
        }
    } else {
        match t.matches(':').count() {
            0 => (t, None),
            1 => {
                let (h, p) = t.split_once(':')?;
                (h, Some(p))
            }
            _ => return None, // 괄호 없는 IPv6는 포트를 가를 수 없다
        }
    };
    if host.is_empty() {
        return None;
    }
    let port = match port {
        None => default_port,
        Some(p) => {
            if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let n: u32 = p.trim_start_matches('0').parse().unwrap_or(0);
            if p.len() > 10 || n == 0 || n > 65535 {
                return None;
            }
            n as u16
        }
    };
    Some((host.to_string(), port))
}

/// sumun이 듣는 주소인가: `localhost`(대소문자·끝 점), IPv4 모양(10진·8진·16진·줄인 꼴)이 정확히 127.0.0.1, `::1`·`::ffff:127.0.0.1`.
/// 127.0.0.2 같은 다른 루프백은 sumun이 듣지 않으므로 아니다(K19)
pub fn is_sumun_host(h: &str) -> bool {
    let h = h.trim();
    let h = h.strip_prefix('[').and_then(|x| x.strip_suffix(']')).unwrap_or(h);
    let lower = h.to_ascii_lowercase();
    let name = lower.strip_suffix('.').unwrap_or(&lower);
    if name == "localhost" {
        return true;
    }
    if let Ok(v6) = h.parse::<std::net::Ipv6Addr>() {
        return v6 == std::net::Ipv6Addr::LOCALHOST || v6.to_ipv4_mapped() == Some(std::net::Ipv4Addr::LOCALHOST);
    }
    ipv4_aton(name) == Some(0x7F00_0001)
}

// inet_aton·WHATWG 모양 IPv4: 1~4 조각, 조각마다 10진·0 접두 8진·0x 16진, 마지막 조각이 남은 바이트를 채운다
fn ipv4_aton(s: &str) -> Option<u32> {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.is_empty() || parts.len() > 4 {
        return None;
    }
    let mut nums = Vec::with_capacity(parts.len());
    for p in &parts {
        nums.push(aton_part(p)?);
    }
    let n = nums.len();
    let last = nums[n - 1];
    if nums[..n - 1].iter().any(|x| *x > 255) {
        return None;
    }
    let max_last: u64 = [0xFFFF_FFFF, 0xFF_FFFF, 0xFFFF, 0xFF][n - 1];
    if last > max_last {
        return None;
    }
    let mut v: u64 = 0;
    for (i, x) in nums[..n - 1].iter().enumerate() {
        v |= x << (24 - 8 * i);
    }
    Some((v | last) as u32)
}

fn aton_part(p: &str) -> Option<u64> {
    let (digits, radix) = if let Some(h) = p.strip_prefix("0x").or_else(|| p.strip_prefix("0X")) {
        if h.is_empty() {
            return Some(0);
        }
        (h, 16)
    } else if p.len() > 1 && p.starts_with('0') {
        (&p[1..], 8)
    } else {
        (p, 10)
    };
    if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) || digits.len() > 12 {
        return None;
    }
    u64::from_str_radix(digits, radix).ok().filter(|v| *v <= 0xFFFF_FFFF)
}

/// PAC 주소(AutoConfigURL) → 호스트·포트. http(기본 80)·https(기본 443)만. 내용은 받지 않는다(D8)
pub fn pac_target(url: &str) -> Option<(String, u16)> {
    let u = url.trim();
    let (rest, default_port) = if u.len() >= 7 && u[..7].eq_ignore_ascii_case("http://") {
        (&u[7..], 80)
    } else if u.len() >= 8 && u[..8].eq_ignore_ascii_case("https://") {
        (&u[8..], 443)
    } else {
        return None;
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let auth = &rest[..end];
    let auth = auth.rsplit_once('@').map(|(_, a)| a).unwrap_or(auth);
    authority(auth, default_port)
}

/// Connections 이진 값: [버전 u32][카운터 u32][flags u32][길이 u32][프록시][길이 u32][예외][길이 u32][PAC 주소]…
/// 16바이트보다 짧거나 프록시 문자열 길이가 맞지 않으면 None. 예외·PAC 칸이 없으면(WinHTTP 값) 빈 글자
pub fn parse_conn(b: &[u8]) -> Option<Conn> {
    if b.len() < 16 {
        return None;
    }
    let u32_at = |i: usize| -> Option<u32> { b.get(i..i + 4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]])) };
    let flags = u32_at(8)?;
    let mut i = 12;
    let mut field = |required: bool| -> Option<String> {
        let Some(n) = u32_at(i) else {
            return if required { None } else { Some(String::new()) };
        };
        let n = n as usize;
        if n > 65536 || i + 4 + n > b.len() {
            return None;
        }
        let s: String = b[i + 4..i + 4 + n].iter().map(|c| *c as char).collect();
        i += 4 + n;
        Some(s)
    };
    let proxy = field(true)?;
    let _bypass = field(false)?;
    let pac = field(false)?;
    Some(Conn { flags, proxy, pac })
}

/// 실제로 쓰이는 프록시 대상 모두. 프록시 = ProxyEnable 또는 이진 flags 0x2(K22 — 흔적만이면 무시, W6),
/// PAC = AutoConfigURL 또는 이진 flags 0x4(K20), WinHTTP flags 0x2(K26). 자동 감지(0x8)만이면 없음(K21·W5)
pub fn targets(sp: &SysProxy) -> Vec<(String, u16)> {
    let mut out = Vec::new();
    let conn_proxy = sp.conn.as_ref().is_some_and(|c| c.flags & 0x2 != 0);
    if sp.enable || conn_proxy {
        out.extend(parse_list(&sp.server));
    }
    if let Some(c) = &sp.conn {
        if conn_proxy {
            out.extend(parse_list(&c.proxy));
        }
        if c.flags & 0x4 != 0 && !c.pac.trim().is_empty() {
            out.extend(pac_target(&c.pac));
        }
    }
    if !sp.pac.trim().is_empty() {
        out.extend(pac_target(&sp.pac));
    }
    if let Some(w) = &sp.winhttp {
        if w.flags & 0x2 != 0 {
            out.extend(parse_list(&w.proxy));
        }
    }
    out
}

/// 시스템 프록시가 sumun 주소의 이 포트를 가리키는가(D9 — 정확한 포트 일치만)
pub fn points_to(sp: &SysProxy, port: u16) -> bool {
    targets(sp).iter().any(|(h, p)| *p == port && is_sumun_host(h))
}

/// 시작 때(K28·K29): 시스템 프록시가 가리키는 sumun 주소 포트 중 이번 포트가 아니고 아무도 듣지 않는 것.
/// 남이 듣는 포트(다른 sumun·다른 프록시 — W3)는 아니다. `listening` = 127.0.0.1의 그 포트에 연결되는가
pub fn stale_port(sp: &SysProxy, this_port: Option<u16>, listening: &dyn Fn(u16) -> bool) -> Option<u16> {
    targets(sp).into_iter().filter(|(h, p)| is_sumun_host(h) && Some(*p) != this_port).map(|(_, p)| p).find(|p| !listening(*p))
}

/// 트레이 "종료" 때(K17): 이 프로세스가 bind한 포트를 가리키는가. 다른 sumun의 포트는 아니다(K32·W3)
pub fn exit_warning(sp: &SysProxy, bound: Option<u16>) -> bool {
    bound.is_some_and(|p| points_to(sp, p))
}

/// 정책 ProxySettingsPerUser가 0이면 머신 공통(HKLM) 설정을 본다(K24)
pub fn machine_hive(per_user: Option<u32>) -> bool {
    per_user == Some(0)
}

/// 시험 입력 JSON `{ "ProxyEnable":1, "ProxyServer":"…", "AutoConfigURL":"", "flags":9 }` — flags는 이진 값 flags(서버·PAC 글자는 같은 값).
/// 객체가 아니면 None
pub fn from_test_json(s: &str) -> Option<SysProxy> {
    let v: serde_json::Value = serde_json::from_str(s).ok()?;
    let o = v.as_object()?;
    let text = |k: &str| o.get(k).and_then(|x| x.as_str()).unwrap_or_default().to_string();
    let server = text("ProxyServer");
    let pac = text("AutoConfigURL");
    let flags = o.get("flags").and_then(|x| x.as_u64()).map(|f| f as u32);
    Some(SysProxy {
        enable: o.get("ProxyEnable").and_then(|x| x.as_u64()) == Some(1),
        conn: flags.map(|flags| Conn { flags, proxy: server.clone(), pac: pac.clone() }),
        server,
        pac,
        winhttp: None,
    })
}

/// 지금 시스템 프록시 설정. 읽지 못한 값은 없음으로 본다(경고하지 않는 쪽)
pub fn read() -> SysProxy {
    if cfg!(debug_assertions) {
        if let Some(f) = std::env::var_os("SUMUN_TEST_SYSPROXY") {
            return std::fs::read_to_string(f).ok().and_then(|s| from_test_json(&s)).unwrap_or_default();
        }
    }
    read_registry()
}

#[cfg(windows)]
fn read_registry() -> SysProxy {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    const IS: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
    const CONN: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\\Connections";
    let per_user = reg::dword(HKEY_LOCAL_MACHINE, "SOFTWARE\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings", "ProxySettingsPerUser");
    let root = if machine_hive(per_user) { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
    SysProxy {
        enable: reg::dword(root, IS, "ProxyEnable") == Some(1),
        server: reg::sz(root, IS, "ProxyServer").unwrap_or_default(),
        pac: reg::sz(root, IS, "AutoConfigURL").unwrap_or_default(),
        conn: reg::binary(root, CONN, "DefaultConnectionSettings").and_then(|b| parse_conn(&b)),
        winhttp: reg::binary(HKEY_LOCAL_MACHINE, CONN, "WinHttpSettings").and_then(|b| parse_conn(&b)),
    }
}

#[cfg(not(windows))]
fn read_registry() -> SysProxy {
    SysProxy::default()
}

#[cfg(windows)]
mod reg {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY, RRF_RT_REG_BINARY, RRF_RT_REG_DWORD, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};

    // 값 하나의 바이트(1MiB까지). 키·값이 없거나 형이 다르면 None. 읽기만 한다
    fn raw(root: HKEY, sub: &str, name: &str, kind: u32) -> Option<Vec<u8>> {
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let (sub, name) = (wide(sub), wide(name));
        let mut len: u32 = 0;
        // SAFETY: 문자열은 NUL로 끝나고, 크기만 묻는다(버퍼 없음)
        let r = unsafe { RegGetValueW(root, sub.as_ptr(), name.as_ptr(), kind, std::ptr::null_mut(), std::ptr::null_mut(), &mut len) };
        if r != 0 || len as usize > 1024 * 1024 {
            return None;
        }
        let mut buf = vec![0u8; len as usize + 2];
        let mut got = buf.len() as u32;
        // SAFETY: 버퍼와 길이는 위에서 만든 것
        let r = unsafe { RegGetValueW(root, sub.as_ptr(), name.as_ptr(), kind, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut got) };
        if r != 0 {
            return None;
        }
        buf.truncate((got as usize).min(buf.len()));
        Some(buf)
    }

    pub fn dword(root: HKEY, sub: &str, name: &str) -> Option<u32> {
        let b = raw(root, sub, name, RRF_RT_REG_DWORD)?;
        (b.len() >= 4).then(|| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn sz(root: HKEY, sub: &str, name: &str) -> Option<String> {
        let b = raw(root, sub, name, RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ)?;
        let w: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        Some(String::from_utf16_lossy(&w).trim_end_matches('\0').to_string())
    }

    pub fn binary(root: HKEY, sub: &str, name: &str) -> Option<Vec<u8>> {
        raw(root, sub, name, RRF_RT_REG_BINARY)
    }
}

/// [PKG-7] 시작 때: 시스템 프록시가 가리키는 이 PC 포트를 sumun이 아닌 프로그램이 받고 있음(가짜 프록시 — PKG 보고서 F4)
pub const FOREIGN_WARNING: &str = "⚠ 시스템 프록시가 sumun이 아닌 프로그램이 받는 이 PC 포트를 가리킴(그 프로그램이 브라우저 요청을 받을 수 있음)";

/// [PKG-7] sumun 호스트가 어느 주소 갈래로 연결되는가
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Family {
    /// 127.0.0.1(IPv4 여러 표기, ::ffff:127.0.0.1 매핑 포함)
    V4,
    /// ::1
    V6,
    /// localhost — 브라우저는 ::1과 127.0.0.1을 차례로 시도한다 [추측]
    Both,
}

/// [PKG-7] sumun 호스트의 주소 갈래(sumun 호스트가 아니면 None)
pub fn host_family(h: &str) -> Option<Family> {
    if !is_sumun_host(h) {
        return None;
    }
    let t = h.trim();
    let t = t.strip_prefix('[').and_then(|x| x.strip_suffix(']')).unwrap_or(t);
    match t.parse::<std::net::Ipv6Addr>() {
        Ok(v6) if v6 == std::net::Ipv6Addr::LOCALHOST => Some(Family::V6),
        Ok(_) => Some(Family::V4),
        Err(_) if t.to_ascii_lowercase().trim_end_matches('.') == "localhost" => Some(Family::Both),
        Err(_) => Some(Family::V4),
    }
}

/// [PKG-7] 시작 때(F4): 시스템 프록시가 가리키는 sumun 호스트 포트 중, 이번 포트가 아니고 그 갈래의 주인이 sumun이 아닌 것.
/// `owners(q)` = (127.0.0.1:q 주인이 sumun인가, [::1]:q 주인이 sumun인가) — None은 듣는 프로그램 없음(OS 듣기 표).
/// 실행 파일을 열 수 없는 주인은 부르는 쪽이 Some(false)로 준다(아님으로). 아무도 없으면 이 경고가 아니라 STALE(stale_port)
pub fn foreign_port(sp: &SysProxy, this_port: Option<u16>, owners: &dyn Fn(u16) -> (Option<bool>, Option<bool>)) -> Option<u16> {
    targets(sp).into_iter().find_map(|(h, q)| {
        let fam = host_family(&h)?;
        if Some(q) == this_port {
            return None;
        }
        let (v4, v6) = owners(q);
        let relevant: &[Option<bool>] = match fam {
            Family::V4 => &[v4],
            Family::V6 => &[v6],
            Family::Both => &[v4, v6],
        };
        relevant.contains(&Some(false)).then_some(q)
    })
}
