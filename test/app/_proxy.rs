// [APP-6] 테스트 도우미: 이름표 해석기·이 PC 주소·허용 설정을 넣은 프록시, 연결 수를 세는 목적지, raw 요청
use std::io::{self, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use sumun::core::allow::Allow;
use sumun::core::dest::Net;
use sumun::core::flow::{Flow, FlowLog};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_full, Limits};

pub struct Proxy {
    pub port: u16,
    pub log: Arc<FlowLog>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
}

// 이름표: "allowed.test"·"rebind.test" → 127.0.0.1. 이 PC 주소 = 192.168.1.50
pub fn proxy_with(settings: &[u8]) -> Proxy {
    let allow = Allow::parse(settings).expect("설정 해석");
    let resolve = Arc::new(|name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        match name {
            "allowed.test" | "rebind.test" => Ok(vec![SocketAddr::new("127.0.0.1".parse().unwrap(), port)]),
            _ => Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름")),
        }
    });
    let own: Vec<IpAddr> = vec!["192.168.1.50".parse().unwrap()];
    let net = Net { resolve, own_ips: Arc::new(move || own.clone()) };
    let limits = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(5) };
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            let log = Arc::new(FlowLog::new());
            serve_full(b, log.clone(), limits.clone(), net.clone(), allow.clone());
            return Proxy { port: p, log };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

pub fn proxy() -> Proxy {
    proxy_with(br#"{"allow": ["allowed.test"]}"#)
}

pub struct Dest {
    pub port: u16,
    accepted: Arc<AtomicUsize>,
}

impl Dest {
    pub fn count(&self) -> usize {
        thread::sleep(Duration::from_millis(300));
        self.accepted.load(Ordering::SeqCst)
    }
}

// 127.0.0.1의 목적지: 연결 수를 세고 200 ok
pub fn dest() -> Dest {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let a = accepted.clone();
    thread::spawn(move || {
        for c in l.incoming() {
            let Ok(mut k) = c else { continue };
            a.fetch_add(1, Ordering::SeqCst);
            thread::spawn(move || {
                k.set_read_timeout(Some(Duration::from_millis(500))).ok();
                let mut buf = [0u8; 4096];
                let _ = k.read(&mut buf);
                k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok").ok();
            });
        }
    });
    Dest { port, accepted }
}

pub struct Resp {
    pub status: u16,
    pub raw: String,
}

pub fn send(port: u16, raw: &str) -> Resp {
    let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(8))).unwrap();
    let _ = c.write_all(raw.as_bytes());
    let mut out = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                out.extend_from_slice(&buf[..n]);
                if raw.starts_with("CONNECT") && out.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
        }
    }
    let raw_s = String::from_utf8_lossy(&out).to_string();
    let status = raw_s.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    Resp { status, raw: raw_s }
}

// 메서드·URL·머리 줄들
pub fn req(port: u16, method: &str, url: &str, headers: &[(&str, &str)]) -> Resp {
    let mut s = format!("{method} {url} HTTP/1.1\r\nHost: x\r\n");
    for (n, v) in headers {
        s.push_str(&format!("{n}: {v}\r\n"));
    }
    s.push_str("Content-Length: 0\r\n\r\n");
    send(port, &s)
}

pub fn connect(port: u16, target: &str) -> Resp {
    send(port, &format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n"))
}

pub fn last(p: &Proxy) -> Flow {
    thread::sleep(Duration::from_millis(200));
    p.log.since(0).last().cloned().expect("기록 1건 이상")
}
