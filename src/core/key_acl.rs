//! [NET-3f] 기록 키 권한 판정(OS를 부르지 않는다 — 보안 설명자 읽기·자기 시험은 `reg_store`).
//! 사례 docs/ai/net3f-cases.md F1~F13·F20·F22, net3e-cases R1·R2·R21. 결정 D-R5·D-F1~D-F3·D-F7~D-F9.
//! - 허용 주체: SY·BA는 무엇이든. 서비스 SID는 Parameters에서 값 읽기·쓰기만, 서비스 키·Security에서 읽기만.
//!   그 밖 주체는 읽기 계열(0x20019)만 — 읽기는 열려 있어도 된다(R21·D-R4).
//! - 주인은 SY·BA만(F6·D-F9). 주인 없음·DACL 없음·NULL DACL은 거부(F7). OWNER RIGHTS는 그 주인의 권한이라 주인 확인으로 갈음한다.
//! - 표기를 정규화한다: 권한은 16진·두 글자(일반 권한은 키 권한으로), SID는 별칭·16진 하위 권한·앞 0·소문자(F2·F3).
//!   모르는 권한 비트는 쓰기로 본다(D-F7). 모르는 글자·ACE 종류·플래그·망가진 글자는 거부한다(F4·F22).
//! - 거부 ACE는 막아 준 것으로 치지 않는다(D-F3) — 허용 계열 ACE 하나하나가 규칙 안이어야 한다(F5·F10).
//! - 조건·객체·콜백 허용 ACE는 조건과 상관없이 권한을 준 것으로 본다(F4). 상속 전용 ACE도 같은 규칙(F8),
//!   다만 상속 전용 CREATOR OWNER는 서비스 키·Security에서만 허용(SCM 기본 모양 — D-F2 (가)).
use crate::core::service::SERVICE_SID;
use crate::core::trace_record::{CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED, CODE_UNREADABLE};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// `Services\sumun-collector`
    Service,
    /// `Services\sumun-collector\Security`
    Security,
    /// `Services\sumun-collector\Parameters`
    Parameters,
}

/// 키 하나를 본 결과(실제는 `reg_store::probe_key`)
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Probe {
    /// 키 없음(2)
    Missing,
    /// 열기·보안 설명자 읽기 실패(오류 번호)
    Unreadable(u32),
    /// 주인·DACL 글자와 이 프로세스가 받는 권한
    Seen { sddl: String, granted: u32 },
}

/// 읽기 계열: KEY_QUERY_VALUE·KEY_ENUMERATE_SUB_KEYS·KEY_NOTIFY·READ_CONTROL
pub const READ: u32 = 0x0002_0019;
/// KEY_SET_VALUE
pub const SET_VALUE: u32 = 0x2;
/// 보안 설명자 글자 길이 상한(F22)
pub const MAX_SDDL: usize = 256 * 1024;

pub(crate) const SY: &str = "S-1-5-18";
pub(crate) const BA: &str = "S-1-5-32-544";
const CO: &str = "S-1-3-0";
pub(crate) const OW: &str = "S-1-3-4";

// SDDL 별칭(SID 자리). 정규형으로 바꿀 필요가 있는 것만 SID를 적고, 나머지는 "그 밖 주체"
const ALIASES: &[&str] = &[
    "AA", "AC", "AN", "AO", "AP", "AS", "AU", "BA", "BG", "BO", "BU", "CA", "CD", "CG", "CN", "CO", "CY", "DA", "DC", "DD", "DG", "DU", "EA", "ED", "EK", "ER", "ES", "HA",
    "HI", "IS", "IU", "KA", "LA", "LG", "LS", "LU", "LW", "ME", "MP", "MU", "NO", "NS", "NU", "OW", "PA", "PO", "PS", "PU", "RA", "RC", "RD", "RE", "RM", "RO", "RS",
    "RU", "SA", "SI", "SO", "SP", "SS", "SU", "SY", "UD", "WD", "WR",
];

fn right_bits(code: &str) -> Option<u32> {
    Some(match code {
        "GA" => 0x1000_0000,
        "GR" => 0x8000_0000,
        "GW" => 0x4000_0000,
        "GX" => 0x2000_0000,
        "RC" => 0x0002_0000,
        "SD" => 0x0001_0000,
        "WD" => 0x0004_0000,
        "WO" => 0x0008_0000,
        "KA" => 0x000F_003F,
        "KR" => 0x0002_0019,
        "KW" => 0x0002_0006,
        "KX" => 0x0002_0019,
        "FA" => 0x001F_01FF,
        "FR" => 0x0012_0089,
        "FW" => 0x0012_0116,
        "FX" => 0x0012_00A0,
        "CC" => 0x1,
        "DC" => 0x2,
        "LC" => 0x4,
        "SW" => 0x8,
        "RP" => 0x10,
        "WP" => 0x20,
        "DT" => 0x40,
        "LO" => 0x80,
        "CR" => 0x100,
        _ => return None,
    })
}

/// 권한 칸 → 날 마스크(일반 권한 비트 그대로). [NET-5b] 매핑은 개체 종류마다 다르므로 나눔(서비스는 `svc_acl`)
fn raw_rights(s: &str) -> Option<u32> {
    let raw = if let Some(h) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        if h.is_empty() || h.len() > 8 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        u32::from_str_radix(h, 16).ok()?
    } else {
        if s.is_empty() || !s.len().is_multiple_of(2) || !s.is_ascii() {
            return None;
        }
        let mut m = 0u32;
        for i in (0..s.len()).step_by(2) {
            m |= right_bits(&s[i..i + 2].to_ascii_uppercase())?;
        }
        m
    };
    Some(raw)
}

/// 일반 권한 → 키 권한(GENERIC_READ·EXECUTE → KEY_READ, WRITE → KEY_WRITE, ALL → KEY_ALL_ACCESS)
pub(crate) fn key_generic(raw: u32) -> u32 {
    let mut m = raw & 0x0FFF_FFFF;
    if raw & 0x8000_0000 != 0 || raw & 0x2000_0000 != 0 {
        m |= READ; // GENERIC_READ·GENERIC_EXECUTE → KEY_READ
    }
    if raw & 0x4000_0000 != 0 {
        m |= 0x0002_0006; // GENERIC_WRITE → KEY_WRITE
    }
    if raw & 0x1000_0000 != 0 {
        m |= 0x000F_003F; // GENERIC_ALL → KEY_ALL_ACCESS
    }
    m & !0x1000_0000
}

fn num(s: &str, max: u64) -> Option<u64> {
    let v = if let Some(h) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        if h.is_empty() || h.len() > 12 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        u64::from_str_radix(h, 16).ok()?
    } else {
        if s.is_empty() || s.len() > 20 || !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse::<u64>().ok()?
    };
    (v <= max).then_some(v)
}

/// SID 칸 → 정규형(`S-1-<십진>-<십진>…` 또는 `alias:XX`). 망가지면 None
pub(crate) fn parse_sid(s: &str) -> Option<String> {
    if s.len() == 2 && s.bytes().all(|b| b.is_ascii_alphabetic()) {
        let a = s.to_ascii_uppercase();
        if !ALIASES.contains(&a.as_str()) {
            return None;
        }
        return Some(match a.as_str() {
            "SY" => SY.to_string(),
            "BA" => BA.to_string(),
            "CO" => CO.to_string(),
            "OW" => OW.to_string(),
            "LS" => "S-1-5-19".to_string(),
            _ => format!("alias:{a}"),
        });
    }
    let rest = s.strip_prefix("S-").or_else(|| s.strip_prefix("s-"))?;
    let parts: Vec<&str> = rest.split('-').collect();
    if parts.len() < 3 || parts.len() > 17 || parts[0] != "1" {
        return None;
    }
    let auth = num(parts[1], (1u64 << 48) - 1)?;
    let mut out = format!("S-1-{auth}");
    for p in &parts[2..] {
        out.push_str(&format!("-{}", num(p, u32::MAX as u64)?));
    }
    Some(out)
}

pub(crate) struct Ace {
    pub(crate) allow: bool,
    pub(crate) inherit_only: bool,
    pub(crate) mask: u32,
    pub(crate) sid: String,
}

fn parse_ace(body: &str, map: fn(u32) -> u32) -> Option<Ace> {
    let f: Vec<&str> = body.splitn(7, ';').collect();
    if f.len() < 6 {
        return None;
    }
    let (allow, conditional) = match f[0] {
        "A" | "OA" => (true, false),
        "XA" | "ZA" => (true, true),
        "D" | "OD" => (false, false),
        "XD" => (false, true),
        _ => return None,
    };
    // 조건 칸은 조건 ACE에만, 반드시 괄호로
    match (conditional, f.get(6)) {
        (false, None) => {}
        (true, Some(c)) if c.starts_with('(') && c.ends_with(')') => {}
        _ => return None,
    }
    if !f[1].len().is_multiple_of(2) || !f[1].is_ascii() {
        return None;
    }
    let mut inherit_only = false;
    for i in (0..f[1].len()).step_by(2) {
        match &f[1][i..i + 2] {
            "IO" => inherit_only = true,
            "OI" | "CI" | "NP" | "ID" | "SA" | "FA" => {}
            _ => return None,
        }
    }
    let mask = map(raw_rights(f[2])?);
    let sid = parse_sid(f[5])?;
    Some(Ace { allow, inherit_only, mask, sid })
}

pub(crate) struct Parsed {
    pub(crate) owner: String,
    pub(crate) aces: Vec<Ace>,
}

/// O:·G:·D:·S: 칸(이 차례로, 한 번씩). DACL은 필수, NULL DACL 거부. `map` = 일반 권한 매핑(개체 종류마다)
pub(crate) fn parse_with(sddl: &str, map: fn(u32) -> u32) -> Result<Parsed, &'static str> {
    if sddl.len() > MAX_SDDL {
        return Err("너무 김");
    }
    if !sddl.bytes().all(|b| (0x20..0x7f).contains(&b)) {
        return Err("인쇄 가능한 ASCII가 아님");
    }
    let b = sddl.as_bytes();
    // 깊이 0에서 "X:"가 시작하는 자리
    let mut marks: Vec<(u8, usize)> = Vec::new();
    let mut depth = 0i32;
    for i in 0..b.len() {
        match b[i] {
            b'(' => depth += 1,
            b')' => {
                depth -= 1;
                if depth < 0 {
                    return Err("괄호");
                }
            }
            c @ (b'O' | b'G' | b'D' | b'S') if depth == 0 && b.get(i + 1) == Some(&b':') => marks.push((c, i)),
            _ => {}
        }
    }
    if depth != 0 {
        return Err("괄호");
    }
    if marks.first().map(|m| m.1) != Some(0) {
        return Err("칸으로 시작하지 않음");
    }
    let order = |c: u8| match c {
        b'O' => 0,
        b'G' => 1,
        b'D' => 2,
        _ => 3,
    };
    let mut owner = None;
    let mut dacl = None;
    for (n, &(c, at)) in marks.iter().enumerate() {
        if n > 0 && order(marks[n - 1].0) >= order(c) {
            return Err("칸 차례·겹침");
        }
        let end = marks.get(n + 1).map(|m| m.1).unwrap_or(b.len());
        let val = &sddl[at + 2..end];
        match c {
            b'O' => owner = Some(val),
            b'D' => dacl = Some(val),
            _ => {}
        }
    }
    let owner = parse_sid(owner.ok_or("주인 없음")?).ok_or("주인 SID")?;
    let dacl = dacl.ok_or("DACL 없음")?;
    let first = dacl.find('(').unwrap_or(dacl.len());
    let mut flags = &dacl[..first];
    while !flags.is_empty() {
        if flags.starts_with("NO_ACCESS_CONTROL") {
            return Err("NULL DACL");
        } else if let Some(r) = flags.strip_prefix("AI").or_else(|| flags.strip_prefix("AR")).or_else(|| flags.strip_prefix('P')) {
            flags = r;
        } else {
            return Err("DACL 플래그");
        }
    }
    let mut aces = Vec::new();
    let rest = &dacl.as_bytes()[first..];
    let mut i = 0;
    while i < rest.len() {
        if rest[i] != b'(' {
            return Err("ACE 사이 글자");
        }
        let mut d = 0;
        let mut j = i;
        loop {
            match rest[j] {
                b'(' => d += 1,
                b')' => d -= 1,
                _ => {}
            }
            if d == 0 {
                break;
            }
            j += 1;
            if j >= rest.len() {
                return Err("괄호");
            }
        }
        let body = &dacl[first + i + 1..first + j];
        aces.push(parse_ace(body, map).ok_or("ACE")?);
        i = j + 1;
    }
    Ok(Parsed { owner, aces })
}

/// 보안 설명자 글자(주인·DACL)를 판정한다
pub fn judge_sddl(kind: Kind, sddl: &str) -> Result<(), &'static str> {
    let p = parse_with(sddl, key_generic)?;
    if p.owner != SY && p.owner != BA {
        return Err("주인이 SY·BA가 아님");
    }
    let svc = parse_sid(SERVICE_SID).ok_or("서비스 SID")?;
    for a in p.aces.iter().filter(|a| a.allow) {
        let free = a.sid == SY || a.sid == BA || a.sid == OW || (a.sid == CO && a.inherit_only && kind != Kind::Parameters);
        let allowed = if free {
            u32::MAX
        } else if a.sid == svc {
            if kind == Kind::Parameters {
                READ | SET_VALUE
            } else {
                READ
            }
        } else {
            READ
        };
        if a.mask & !allowed != 0 {
            return Err("허용 주체 밖에 쓰기 계열");
        }
    }
    Ok(())
}

/// 서비스 자신이 그 키에서 받는 권한을 판정한다(F13)
pub fn judge_granted(kind: Kind, granted: u32) -> Result<(), &'static str> {
    let allowed = if kind == Kind::Parameters { READ | SET_VALUE } else { READ };
    if granted & !allowed != 0 {
        return Err("받은 권한에 쓰기 계열");
    }
    Ok(())
}

/// 키 셋을 본 결과 → 시작 못함 번호(D-F1 (다)·D-F8). 서비스 키·Parameters 없음은 "읽지 못함"(net3e R9), Security 없음은 통과(F12).
/// SCM SD 판정 없이 키만 보는 길 — Security 못 읽음은 어떤 번호든 "확인 못 함"(net5f T8)
pub fn judge_keys(service: &Probe, security: &Probe, parameters: &Probe) -> Result<(), u32> {
    for (kind, p) in [(Kind::Service, service), (Kind::Security, security), (Kind::Parameters, parameters)] {
        judge_one(kind, p)?;
    }
    Ok(())
}

// 키 하나
fn judge_one(kind: Kind, p: &Probe) -> Result<(), u32> {
    match p {
        Probe::Missing if kind == Kind::Security => Ok(()),
        Probe::Missing => Err(CODE_UNREADABLE),
        Probe::Unreadable(_) => Err(CODE_KEY_UNVERIFIED),
        Probe::Seen { sddl, granted } => {
            if judge_sddl(kind, sddl).is_err() || judge_granted(kind, *granted).is_err() {
                Err(CODE_KEY_UNSAFE)
            } else {
                Ok(())
            }
        }
    }
}

/// [NET-5f] Security 자기 시험에서 열어 볼 쓰기 계열 비트: 값 쓰기·하위 키 만들기·링크 만들기·DELETE·WRITE_DAC·WRITE_OWNER
pub const WRITE_BITS: [u32; 6] = [0x2, 0x4, 0x20, 0x1_0000, 0x4_0000, 0x8_0000];

/// [NET-5f] 서비스 토큰으로 Security 경로를 연 결과(D-T1 (다) ②·D-T7)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SecurityTest {
    /// 쓰기 계열 비트마다 따라감·OPEN_LINK로 열어 열린 비트의 합
    pub opened: u32,
    /// OPEN_LINK로 열어 `SymbolicLinkValue`가 보였음
    pub link: bool,
}

/// [NET-5f] SCM SD 판정이 같은 확인 안에서 먼저 통과한 뒤의 키 판정(D-T1 (다), 사례 net5f-cases T1~T8·T11·T13·T14).
/// 차례는 서비스 키 → Security → Parameters, 첫 오류(서비스 키 판정 통과가 갈음 근거 ③).
/// Security: 자기 시험에서 읽기 계열 밖 비트가 열렸거나 링크면 0x2000_0004(D-T5·D-T7). 못 읽음은 **5일 때만** 통과(D-T6 —
/// SCM이 만든 보호 SY·BA 키의 모양, ② 자기 시험이 깨끗할 때). 없음은 통과(D-T4), 읽히면 NET-3f 판정 그대로.
/// 서비스 토큰에 없는 주체(IU·사람 계정)의 Security 쓰기는 여기서 볼 수 없다(T2) — 설치 때 확인(NET-5i)과 다음 부팅 뒤 SCM SD 판정이 잡는다.
pub fn judge_keys_after_scm(service: &Probe, security: &Probe, test: &SecurityTest, parameters: &Probe) -> Result<(), u32> {
    judge_one(Kind::Service, service)?;
    if test.opened & !READ != 0 || test.link {
        return Err(CODE_KEY_UNSAFE);
    }
    match security {
        Probe::Unreadable(ERROR_ACCESS_DENIED) => {}
        p => judge_one(Kind::Security, p)?,
    }
    judge_one(Kind::Parameters, parameters)
}

const ERROR_ACCESS_DENIED: u32 = 5;
