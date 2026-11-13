// CORE 보안 검토 실험(Rust 표준 라이브러리 + httparse). 저장소 크레이트가 아니다.
// scripts/probe/core-review/run-rust.mjs 가 %TEMP%\sumun-core-review\rprobe 에 복사해 cargo build --offline 으로 만든다.
// 모드: ip | resolve | parse | bind <addr> <secs> <tag>
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener, ToSocketAddrs};
use std::str::FromStr;
use std::time::{Duration, Instant};

fn ip_mode() {
    let list = [
        "127.0.0.1", "127.0.0.2", "0.0.0.0", "10.0.0.1", "172.16.0.1", "192.168.0.1",
        "169.254.1.1", "100.64.0.1", "::1", "::", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
        "::127.0.0.1", "64:ff9b::7f00:1", "fe80::1", "fc00::1", "fd7a:115c:a1e0::1", "fec0::1",
        "2002:7f00:1::1",
    ];
    for s in list {
        let ip = IpAddr::from_str(s).unwrap();
        let canon = ip.to_canonical();
        let (private, link_local) = match ip {
            IpAddr::V4(v4) => (v4.is_private(), v4.is_link_local()),
            IpAddr::V6(v6) => (v6.is_unique_local(), v6.is_unicast_link_local()),
        };
        println!(
            "IP {s:<20} is_loopback={} canonical={} canonical.is_loopback={} is_unspecified={} private/ULA={} link_local={}",
            ip.is_loopback(), canon, canon.is_loopback(), ip.is_unspecified(), private, link_local
        );
    }
    for s in ["127.1", "0x7f000001", "2130706433", "0177.0.0.1", "127.0.0.01", "127.0.0.1.", "LOCALHOST"] {
        println!("PARSE_V4 {s:<12} -> {:?}", Ipv4Addr::from_str(s).map(|a| a.to_string()).map_err(|e| e.to_string()));
    }
    for s in ["::ffff:7f00:1", "0:0:0:0:0:0:0:1", "fe80::1%12"] {
        println!("PARSE_V6 {s:<16} -> {:?}", Ipv6Addr::from_str(s).map(|a| a.to_string()).map_err(|e| e.to_string()));
    }
}

fn resolve_mode() {
    let host = std::env::var("COMPUTERNAME").unwrap_or_default();
    let mut names: Vec<String> = [
        "127.1", "0x7f000001", "2130706433", "0177.0.0.1", "127.000.000.001", "127.0.0.1.",
        "localhost", "LOCALHOST", "localhost.", "foo.localhost", "a.b.localhost", "[::1]",
        "[::ffff:127.0.0.1]", "0", "0.0.0.0", "[fe80::1%1]", "lvh.me",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    names.push(host);
    for n in names {
        let t = Instant::now();
        let r = format!("{n}:80").to_socket_addrs().map(|it| it.map(|a| a.ip().to_string()).collect::<Vec<_>>());
        println!("RESOLVE {n:<20} -> {:?} ({}ms)", r.map_err(|e| e.to_string()), t.elapsed().as_millis());
    }
}

fn parse_mode() {
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("101_headers", {
            let mut s = String::from("HTTP/1.1 200 OK\r\n");
            for i in 0..101 { s.push_str(&format!("X-H{i}: v\r\n")); }
            s.push_str("\r\n");
            s.into_bytes()
        }),
        ("obs_fold_req", b"GET http://a/ HTTP/1.1\r\nHost: a\r\nX: 1\r\n  2\r\n\r\n".to_vec()),
        ("space_before_colon", b"GET http://a/ HTTP/1.1\r\nHost: a\r\nContent-Length : 5\r\n\r\n".to_vec()),
        ("bare_lf", b"GET http://a/ HTTP/1.1\nHost: a\n\n".to_vec()),
        ("nul_in_value", b"GET http://a/ HTTP/1.1\r\nHost: a\r\nX: a\x00b\r\n\r\n".to_vec()),
        ("latin1_value", b"GET http://a/ HTTP/1.1\r\nHost: a\r\nX: caf\xe9\r\n\r\n".to_vec()),
        ("esc_in_value", b"GET http://a/ HTTP/1.1\r\nHost: a\r\nX: \x1b[31mred\r\n\r\n".to_vec()),
        ("utf8_bidi_value", "GET http://a/ HTTP/1.1\r\nHost: a\r\nX: abc\u{202e}gpj.exe\r\n\r\n".as_bytes().to_vec()),
        ("lt_in_target", b"GET http://a/<img src=x onerror=alert(1)> HTTP/1.1\r\nHost: a\r\n\r\n".to_vec()),
        ("connect_html", b"CONNECT <svg/onload=alert(1)>:443 HTTP/1.1\r\nHost: x\r\n\r\n".to_vec()),
        ("utf8_in_target", "GET http://a/\u{d55c} HTTP/1.1\r\nHost: a\r\n\r\n".as_bytes().to_vec()),
        ("space_in_target", b"GET http://a/x y HTTP/1.1\r\nHost: a\r\n\r\n".to_vec()),
        ("two_cl", b"POST http://a/ HTTP/1.1\r\nHost: a\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n".to_vec()),
    ];
    for (name, buf) in cases {
        let is_resp = buf.starts_with(b"HTTP/");
        let mut h = [httparse::EMPTY_HEADER; 100];
        let r: Result<String, String> = if is_resp {
            let mut resp = httparse::Response::new(&mut h);
            resp.parse(&buf).map(|s| format!("{:?} headers={}", s.is_complete(), resp.headers.len())).map_err(|e| e.to_string())
        } else {
            let mut req = httparse::Request::new(&mut h);
            match req.parse(&buf) {
                Ok(s) => {
                    let vals: Vec<String> = req.headers.iter().map(|x| format!("{}={:?}|utf8_ok={}", x.name, String::from_utf8_lossy(x.value), std::str::from_utf8(x.value).is_ok())).collect();
                    Ok(format!("{:?} path={:?} headers={:?}", s.is_complete(), req.path, vals))
                }
                Err(e) => Err(e.to_string()),
            }
        };
        println!("PARSE {name:<20} -> {r:?}");
    }
}

fn bind_mode(addr: &str, secs: u64, tag: &str) {
    match TcpListener::bind(addr) {
        Ok(l) => {
            println!("BIND {addr} OK");
            std::io::stdout().flush().ok();
            l.set_nonblocking(true).ok();
            let end = Instant::now() + Duration::from_secs(secs);
            while Instant::now() < end {
                if let Ok((mut s, _)) = l.accept() {
                    s.set_nonblocking(false).ok();
                    let mut b = [0u8; 64];
                    let _ = s.set_read_timeout(Some(Duration::from_millis(200)));
                    let _ = s.read(&mut b);
                    let _ = s.write_all(format!("I-AM-{tag}\n").as_bytes());
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        Err(e) => println!("BIND {addr} ERR {e}"),
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    match a.get(1).map(|s| s.as_str()) {
        Some("ip") => ip_mode(),
        Some("resolve") => resolve_mode(),
        Some("parse") => parse_mode(),
        Some("bind") => bind_mode(&a[2], a[3].parse().unwrap(), &a[4]),
        _ => eprintln!("usage: ip|resolve|parse|bind <addr> <secs> <tag>"),
    }
}
