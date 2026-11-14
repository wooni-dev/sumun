//! [CORE-3] CONNECT 터널(복호화 없음, 사례 core3-cases.md).
//! - `parse_authority`: CONNECT 대상은 `호스트:포트`만(결정 K7). 호스트는 ASCII 이름 `[A-Za-z0-9._-]`, 숫자와 점만이면 엄격한 IPv4,
//!   또는 `[IPv6]`(범위 ID 없음). 포트는 십진 1~65535(`+`·앞의 0 없음).
//! - `pipe`: 두 소켓 사이의 바이트를 그대로 흘린다. 머리와 함께 읽은 나머지(첫 패킷의 ClientHello 등)를 먼저 보낸다(T1).
//!   방향마다 스레드 하나, 16KiB 버퍼 — 받는 쪽이 안 읽으면 보내는 쪽 read도 멈춘다(역압, T17).
//!   EOF면 상대 쪽 쓰기만 닫는다(half-close, T3). 읽기·쓰기 오류(RST)면 두 소켓을 모두 닫아 반대 방향도 끝낸다(T4).
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, Shutdown, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;

use super::guard;

fn valid_port(p: &str) -> Option<u16> {
    if p.is_empty() || p.len() > 5 || p.starts_with('0') || !p.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    p.parse::<u16>().ok().filter(|&n| n != 0)
}

fn valid_name(h: &str) -> bool {
    if h.is_empty() || !h.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')) {
        return false;
    }
    // 숫자와 점만이면 IPv4 표기여야 한다(127.1·0177.0.0.1 같은 줄임·8진 표기 거절)
    if h.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return h.parse::<Ipv4Addr>().is_ok();
    }
    true
}

/// `host:port` → (host, port). IPv6는 괄호를 벗긴 주소. 그 밖의 모양은 None
pub fn parse_authority(target: &str) -> Option<(String, u16)> {
    if !target.is_ascii() {
        return None;
    }
    if let Some(rest) = target.strip_prefix('[') {
        let (inside, after) = rest.split_once(']')?;
        inside.parse::<Ipv6Addr>().ok()?;
        let port = valid_port(after.strip_prefix(':')?)?;
        return Some((inside.to_string(), port));
    }
    let (host, port) = target.rsplit_once(':')?;
    if !valid_name(host) {
        return None;
    }
    Some((host.to_string(), valid_port(port)?))
}

fn kill(a: &TcpStream, b: &TcpStream) {
    let _ = a.shutdown(Shutdown::Both);
    let _ = b.shutdown(Shutdown::Both);
}

// from → to 한 방향. 옮긴 바이트를 count에 더한다
fn copy_dir(from: &mut TcpStream, to: &mut TcpStream, count: &AtomicU64) {
    let mut buf = [0u8; 16 * 1024];
    loop {
        match from.read(&mut buf) {
            Ok(0) => {
                let _ = to.shutdown(Shutdown::Write);
                return;
            }
            Ok(n) => {
                if to.write_all(&buf[..n]).is_err() {
                    return kill(from, to);
                }
                count.fetch_add(n as u64, Ordering::Relaxed);
            }
            Err(_) => return kill(from, to),
        }
    }
}

/// 터널을 끝까지 돌리고 (위로, 아래로) 바이트 수를 돌려준다(200 뒤 바이트만, K4).
pub(crate) fn pipe(client: TcpStream, upstream: TcpStream, pre: &[u8]) -> (u64, u64) {
    let up = AtomicU64::new(0);
    let down = Arc::new(AtomicU64::new(0));
    let (mut client, mut upstream) = (client, upstream);
    if !pre.is_empty() {
        if upstream.write_all(pre).is_err() {
            kill(&client, &upstream);
            return (0, 0);
        }
        up.fetch_add(pre.len() as u64, Ordering::Relaxed);
    }
    let (Ok(c2), Ok(u2)) = (client.try_clone(), upstream.try_clone()) else {
        kill(&client, &upstream);
        return (up.load(Ordering::Relaxed), 0);
    };
    let d2 = down.clone();
    let back = thread::Builder::new().spawn(move || {
        let (mut from, mut to) = (u2, c2);
        if guard::isolate(|| copy_dir(&mut from, &mut to, &d2)).is_err() {
            kill(&from, &to);
        }
    });
    let Ok(back) = back else {
        kill(&client, &upstream);
        return (up.load(Ordering::Relaxed), 0);
    };
    if guard::isolate(|| copy_dir(&mut client, &mut upstream, &up)).is_err() {
        kill(&client, &upstream);
    }
    let _ = back.join();
    (up.load(Ordering::Relaxed), down.load(Ordering::Relaxed))
}
