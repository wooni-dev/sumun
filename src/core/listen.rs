//! [CORE-1] 프록시 포트를 127.0.0.1과 [::1]에 둘 다 연다 (CLAUDE.md 보안 규칙, Q3·C9·W8·W9).
//! - [::1]을 먼저 연다: ::1이 남에게 있으면 127.0.0.1은 아예 열지 않는다(한쪽만 열린 순간을 줄임, W8·B2).
//! - 하나라도 실패하면 연 것을 닫고 오류를 돌려준다. 받는 루프는 둘 다 성공한 뒤에만 시작된다(relay::serve).
//! - SO_REUSEADDR를 켜지 않는다: 켜면 같은 사용자의 다른 프로그램도 같은 주소에 bind할 수 있다(W9·H5).
//!   std의 bind는 Windows에서 이 옵션을 켜지 않는다.
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener};

pub struct Bound {
    pub v4: TcpListener,
    pub v6: TcpListener,
}

#[derive(Debug)]
pub enum BindError {
    /// 0: 두 주소가 서로 다른 임의 포트를 받는다(Z1)
    InvalidPort,
    InUse(std::io::Error),
}

pub fn bind_both(port: u16) -> Result<Bound, BindError> {
    if port == 0 {
        return Err(BindError::InvalidPort);
    }
    let v6 = TcpListener::bind(SocketAddr::from((Ipv6Addr::LOCALHOST, port))).map_err(BindError::InUse)?;
    let v4 = match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))) {
        Ok(l) => l,
        Err(e) => {
            drop(v6);
            return Err(BindError::InUse(e));
        }
    };
    Ok(Bound { v4, v6 })
}
