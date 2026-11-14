//! [CORE-4] 목적지 판정 (stub — 첫 구현 커밋에서 채운다)
use std::io;
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::Instant;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Host {
    Ip(IpAddr),
    Local,
    Name(String),
}

pub type Resolve = Arc<dyn Fn(&str, u16) -> io::Result<Vec<SocketAddr>> + Send + Sync>;
pub type OwnIps = Arc<dyn Fn() -> Vec<IpAddr> + Send + Sync>;

#[derive(Clone)]
pub struct Net {
    pub resolve: Resolve,
    pub own_ips: OwnIps,
}

impl Net {
    pub fn system() -> Self {
        Self { resolve: Arc::new(|_, _| Ok(Vec::new())), own_ips: Arc::new(Vec::new) }
    }
}

impl Default for Net {
    fn default() -> Self {
        Self::system()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Connect(Vec<SocketAddr>),
    Rebind(IpAddr),
    Unreachable,
}

pub fn parse_host(_s: &str) -> Option<Host> {
    None
}

pub fn is_internal(_ip: IpAddr) -> bool {
    false
}

pub fn decide(_host: &Host, _port: u16, _net: &Net, _deadline: Instant) -> Decision {
    Decision::Unreachable
}

pub fn connect_staggered(_addrs: &[SocketAddr], _deadline: Instant) -> Option<(TcpStream, SocketAddr)> {
    None
}
