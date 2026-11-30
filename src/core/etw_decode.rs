//! [NET-3b] ETW 이벤트 내용(UserData) 바이트 → 글자 칸(`RawEvent.data`). OS를 부르지 않는다(테스트할 수 있게).
//! 칸의 이름·형은 TDH가 OS에 등록된 공급자 설명(manifest)에서 읽어 `Prop`으로 넘긴다 — 설명은 믿되 **바이트는 믿지 않는다**:
//! DNS-Client는 아무 일반 프로그램이나 같은 이름으로 이벤트를 쓸 수 있다(NET-1 E729). 그래서
//! - 모자란 바이트·끝 없는 글자·상한을 넘는 값·모르는 형을 만나면 **그 칸부터 끝까지 버린다**(앞 칸만 남김 — 패닉·범위 밖 읽기 0).
//! - 숫자는 십진(ETW XML과 같은 꼴 — IPv4 주소·포트도 원래 숫자 그대로, netconn이 푼다), 바이너리는 대문자 16진.
use std::collections::BTreeMap;

/// 글자 칸 하나의 상한(UTF-16 단위·바이트). 넘으면 그 칸부터 버림
pub const MAX_TEXT: usize = 4096;
/// 바이너리 칸 하나의 상한(바이트)
pub const MAX_BINARY: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InType {
    U8,
    I8,
    U16,
    I16,
    U32,
    I32,
    U64,
    I64,
    HexU32,
    HexU64,
    /// 4바이트 BOOL
    Bool,
    /// 포인터 크기(32/64비트 이벤트 머리에 따름)
    Pointer,
    FileTime,
    /// UTF-16 글자(길이가 없으면 NUL까지)
    Utf16,
    /// 1바이트 글자(길이가 없으면 NUL까지)
    Ansi,
    Binary,
    Guid,
    /// 해석하지 않는 형(TDH in-type 번호)
    Other(u16),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Len {
    /// 형의 원래 크기(글자는 NUL까지)
    Natural,
    /// 고정 길이(글자는 글자 수, 바이너리는 바이트)
    Fixed(u32),
    /// 앞 칸(번호)의 값이 길이
    FromProp(usize),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prop {
    pub name: String,
    pub ty: InType,
    pub len: Len,
}

impl Prop {
    pub fn new(name: &str, ty: InType, len: Len) -> Prop {
        Prop { name: name.to_string(), ty, len }
    }
}

/// TDH in-type 번호 → InType
pub fn in_type(n: u16) -> InType {
    match n {
        1 => InType::Utf16,
        2 => InType::Ansi,
        3 => InType::I8,
        4 => InType::U8,
        5 => InType::I16,
        6 => InType::U16,
        7 => InType::I32,
        8 => InType::U32,
        9 => InType::I64,
        10 => InType::U64,
        13 => InType::Bool,
        14 => InType::Binary,
        15 => InType::Guid,
        16 => InType::Pointer,
        17 => InType::FileTime,
        20 => InType::HexU32,
        21 => InType::HexU64,
        x => InType::Other(x),
    }
}

/// 칸을 차례로 읽는다. `ptr`는 포인터 크기(4 또는 8)
pub fn decode(props: &[Prop], data: &[u8], ptr: usize) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    // 길이로 쓸 수 있는 앞 칸의 숫자 값
    let mut nums: Vec<Option<u64>> = Vec::with_capacity(props.len());
    let mut off = 0usize;
    for p in props {
        let rest = &data[off.min(data.len())..];
        let Some((value, used, num)) = one(p, rest, ptr, &nums) else { break };
        off += used;
        nums.push(num);
        out.insert(p.name.clone(), value);
    }
    out
}

fn take(rest: &[u8], n: usize) -> Option<&[u8]> {
    rest.get(..n)
}

fn le(b: &[u8]) -> u64 {
    b.iter().rev().fold(0u64, |a, &x| (a << 8) | x as u64)
}

// (글자 값, 쓴 바이트, 숫자 값)
fn one(p: &Prop, rest: &[u8], ptr: usize, nums: &[Option<u64>]) -> Option<(String, usize, Option<u64>)> {
    let len = match p.len {
        Len::Natural => None,
        Len::Fixed(n) => Some(n as u64),
        Len::FromProp(i) => Some((*nums.get(i)?)?),
    };
    let int = |n: usize, signed: bool| -> Option<(String, usize, Option<u64>)> {
        let b = take(rest, n)?;
        let v = le(b);
        let s = if signed {
            let shift = 64 - 8 * n as u32;
            (((v << shift) as i64) >> shift).to_string()
        } else {
            v.to_string()
        };
        Some((s, n, Some(v)))
    };
    match p.ty {
        InType::U8 => int(1, false),
        InType::I8 => int(1, true),
        InType::U16 => int(2, false),
        InType::I16 => int(2, true),
        InType::U32 => int(4, false),
        InType::I32 => int(4, true),
        InType::U64 | InType::FileTime => int(8, false),
        InType::I64 => int(8, true),
        InType::HexU32 => {
            let b = take(rest, 4)?;
            Some((format!("0x{:X}", le(b)), 4, Some(le(b))))
        }
        InType::HexU64 => {
            let b = take(rest, 8)?;
            Some((format!("0x{:X}", le(b)), 8, Some(le(b))))
        }
        InType::Pointer => {
            if ptr != 4 && ptr != 8 {
                return None;
            }
            let b = take(rest, ptr)?;
            Some((format!("0x{:X}", le(b)), ptr, Some(le(b))))
        }
        InType::Bool => {
            let b = take(rest, 4)?;
            Some(((le(b) != 0).to_string(), 4, Some(le(b))))
        }
        InType::Guid => {
            let b = take(rest, 16)?;
            let d1 = le(&b[0..4]);
            let d2 = le(&b[4..6]);
            let d3 = le(&b[6..8]);
            let mut s = format!("{{{d1:08X}-{d2:04X}-{d3:04X}-{:02X}{:02X}-", b[8], b[9]);
            for x in &b[10..16] {
                s.push_str(&format!("{x:02X}"));
            }
            s.push('}');
            Some((s, 16, None))
        }
        InType::Binary => {
            let n = usize::try_from(len?).ok()?;
            if n > MAX_BINARY {
                return None;
            }
            let b = take(rest, n)?;
            let s: String = b.iter().map(|x| format!("{x:02X}")).collect();
            Some((s, n, None))
        }
        InType::Utf16 => {
            let units: Vec<u16> = match len {
                Some(n) => {
                    let n = usize::try_from(n).ok()?;
                    if n > MAX_TEXT {
                        return None;
                    }
                    let b = take(rest, n.checked_mul(2)?)?;
                    b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect()
                }
                None => {
                    let mut v = Vec::new();
                    let mut found = false;
                    for c in rest.chunks_exact(2) {
                        let u = u16::from_le_bytes([c[0], c[1]]);
                        if u == 0 {
                            found = true;
                            break;
                        }
                        if v.len() >= MAX_TEXT {
                            return None;
                        }
                        v.push(u);
                    }
                    if !found {
                        return None;
                    }
                    let used = (v.len() + 1) * 2;
                    return Some((String::from_utf16_lossy(&v), used, None));
                }
            };
            let used = units.len() * 2;
            let end = units.iter().position(|&u| u == 0).unwrap_or(units.len());
            Some((String::from_utf16_lossy(&units[..end]), used, None))
        }
        InType::Ansi => {
            let (bytes, used) = match len {
                Some(n) => {
                    let n = usize::try_from(n).ok()?;
                    if n > MAX_TEXT {
                        return None;
                    }
                    let b = take(rest, n)?;
                    let end = b.iter().position(|&x| x == 0).unwrap_or(b.len());
                    (&b[..end], n)
                }
                None => {
                    let end = rest.iter().position(|&x| x == 0)?;
                    if end > MAX_TEXT {
                        return None;
                    }
                    (&rest[..end], end + 1)
                }
            };
            Some((String::from_utf8_lossy(bytes).into_owned(), used, None))
        }
        InType::Other(_) => None,
    }
}
