//! [CORE-1] `--port` 값 해석 (R1·W7·G1).
//! 십진 숫자 1~65535만 받는다. `+`·앞의 0·`0`·공백·다른 숫자 글자는 거부한다
//! — 화면에 보이는 포트와 실제 포트가 같은 글자여야 하고, `0`은 두 주소가 서로 다른 포트를 받는다.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PortError;

/// 인자가 없을 때의 포트(G1).
pub const DEFAULT_PORT: u16 = 8080;

pub fn parse_port(s: &str) -> Result<u16, PortError> {
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 5 || b[0] == b'0' || !b.iter().all(u8::is_ascii_digit) {
        return Err(PortError);
    }
    match s.parse::<u32>() {
        Ok(n) if (1..=65535).contains(&n) => Ok(n as u16),
        _ => Err(PortError),
    }
}

/// 명령줄 인자에서 포트를 고른다. `--port=P`와 `--port P`를 받고, 모르는 인자는 무시한다.
/// 값이 없거나 잘못되었거나 서로 다른 값이 두 번 오면 거부한다.
pub fn port_from_args(args: &[String]) -> Result<u16, PortError> {
    let mut found: Option<u16> = None;
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        let value = if let Some(v) = a.strip_prefix("--port=") {
            Some(v)
        } else if a == "--port" {
            i += 1;
            Some(args.get(i).map(String::as_str).ok_or(PortError)?)
        } else {
            None
        };
        if let Some(v) = value {
            let p = parse_port(v)?;
            if found.is_some_and(|f| f != p) {
                return Err(PortError);
            }
            found = Some(p);
        }
        i += 1;
    }
    Ok(found.unwrap_or(DEFAULT_PORT))
}
