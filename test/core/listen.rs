// [CORE-1] 127.0.0.1과 [::1] 같은 포트를 둘 다 잡아야 시작 (Q3·C9·W8·W9·G3)
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::time::Duration;

use socket2::{Domain, Socket, Type};
use sumun::core::listen::bind_both;

fn v4(p: u16) -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], p))
}
fn v6(p: u16) -> SocketAddr {
    SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, p))
}

// 20000~39999에서 두 주소 모두 비어 있는 포트(임시 포트 범위 밖)
fn free_port() -> u16 {
    for i in 0..200u32 {
        let p = 20000 + ((std::process::id() * 7919 + i * 104_729 + nanos()) % 20000) as u16;
        if TcpListener::bind(v4(p)).is_ok() && TcpListener::bind(v6(p)).is_ok() {
            return p;
        }
    }
    panic!("빈 포트를 찾지 못함");
}
fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

fn connects(a: SocketAddr) -> bool {
    TcpStream::connect_timeout(&a, Duration::from_millis(500)).is_ok()
}

// SO_REUSEADDR를 켠 "다른 프로그램" (W9). only_v6 = false면 [::] 이중 스택
fn other(addr: SocketAddr, reuse: bool, dual: bool) -> std::io::Result<Socket> {
    let s = Socket::new(Domain::for_address(addr), Type::STREAM, None)?;
    if reuse {
        s.set_reuse_address(true)?;
    }
    if dual {
        s.set_only_v6(false)?;
    }
    s.bind(&addr.into())?;
    s.listen(16)?;
    Ok(s)
}

#[test]
fn free_port_binds_both_and_others_cannot_join() {
    let p = free_port();
    let b = bind_both(p);
    assert!(b.is_ok());
    let b = b.unwrap();
    assert_eq!(b.v4.local_addr().unwrap(), v4(p));
    assert_eq!(b.v6.local_addr().unwrap(), v6(p));
    // 다른 프로그램: 옵션 없이도, SO_REUSEADDR로도 같은 주소에 끼어들 수 없다
    assert!(other(v4(p), false, false).is_err());
    assert!(other(v6(p), false, false).is_err());
    assert!(other(v4(p), true, false).is_err());
    assert!(other(v6(p), true, false).is_err());
    // 0은 두 주소가 서로 다른 포트를 받으므로 거부(Z1)
    assert!(bind_both(0).is_err());
}

#[test]
fn other_holding_v6_means_refuse_and_leave_v4_closed() {
    let p = free_port();
    let held = TcpListener::bind(v6(p)).unwrap();
    assert!(bind_both(p).is_err());
    // 우리 쪽 127.0.0.1:P 리스너가 남지 않았다
    assert!(!connects(v4(p)));
    drop(held);
    // 긍정 전제: 비면 시작된다
    assert!(bind_both(p).is_ok());
}

#[test]
fn other_holding_v4_means_refuse_and_leave_v6_closed() {
    let p = free_port();
    let held = TcpListener::bind(v4(p)).unwrap();
    assert!(bind_both(p).is_err());
    assert!(!connects(v6(p)));
    drop(held);
    assert!(bind_both(p).is_ok());
}

#[test]
fn wildcard_holder_does_not_block_and_loopback_comes_to_us() {
    // G3: 남이 0.0.0.0:P와 [::]:P(이중 스택)만 잡았으면 시작하고, 루프백 연결은 우리가 받는다
    let p = free_port();
    let w4 = other(SocketAddr::from(([0, 0, 0, 0], p)), false, false).unwrap();
    let w6 = other(SocketAddr::from((std::net::Ipv6Addr::UNSPECIFIED, p)), false, true);
    let b = bind_both(p);
    assert!(b.is_ok());
    let b = b.unwrap();
    for (addr, l) in [(v4(p), &b.v4), (v6(p), &b.v6)] {
        let mut c = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).unwrap();
        l.set_nonblocking(false).unwrap();
        let (mut got, _) = l.accept().unwrap();
        c.write_all(b"x").unwrap();
        let mut buf = [0u8; 1];
        got.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        assert_eq!(got.read(&mut buf).unwrap(), 1);
    }
    drop((w4, w6));
}
