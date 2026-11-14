// CORE-4 보안 검토 실험(별도 컨텍스트 에이전트, 2026-11-14). std만 쓴다.
// 모드:
//   resolve [이름...]   — relay.rs의 resolve와 같은 (host, port).to_socket_addrs()로 풀고 시간과 결과를 찍는다
//   order <port>        — "localhost"를 풀어 나온 순서대로 connect_timeout(10s)을 차례로 시도(relay.rs connect_within 흉내)
//   addrs <port>        — 0.0.0.0·[::]·[::ffff:127.0.0.1]·컴퓨터 이름 주소들로 바로 연결해 본다
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

fn resolve(host: &str, port: u16) -> (Result<Vec<SocketAddr>, String>, u128) {
    let t = Instant::now();
    let r = (host, port).to_socket_addrs().map(|a| a.collect::<Vec<_>>()).map_err(|e| e.to_string());
    (r, t.elapsed().as_millis())
}

fn default_names() -> Vec<String> {
    let host = std::env::var("COMPUTERNAME").unwrap_or_default();
    let mut v: Vec<String> = [
        // localhost 계열
        "localhost", "LOCALHOST", "localhost.", "localhost..", "localhost.localdomain", "ip6-localhost",
        "foo.localhost", "foo.localhost.", "FOO.LOCALHOST", ".localhost", "a..localhost",
        // 예외 글자 실수를 노리는 공개 이름(*.lvh.me는 127.0.0.1)
        "localhost.lvh.me", "x.localhost.lvh.me", "evil-localhost.lvh.me",
        // 공개 이름 → 루프백·사설·특수
        "lvh.me", "LVH.ME", "lvh.me.", "localtest.me", "127.0.0.1.nip.io", "127.0.0.2.nip.io",
        "10.0.0.1.nip.io", "0.0.0.0.nip.io", "169.254.169.254.nip.io", "100.64.0.1.nip.io",
        "224.0.0.1.nip.io", "255.255.255.255.nip.io",
        "--1.sslip.io", "--ffff-7f00-1.sslip.io", "fe80--1.sslip.io", "fd00--1.sslip.io", "64-ff9b--7f00-1.sslip.io",
        // 숫자처럼 생긴 이름·이상한 표기
        "0x7f000001", "2130706433", "0", "127.0.0.1.", "[::1]", "[::ffff:127.0.0.1]", "fe80::1%1", "::1%1",
        "127.0.0.1%1", "lvh.me:80", "127.0.0.1\\", "lvh.me\\", "%6c%76%68.me",
        // 유니코드(Rust는 바이트 그대로 넘긴다)
        "\u{ff4c}\u{ff4f}\u{ff43}\u{ff41}\u{ff4c}\u{ff48}\u{ff4f}\u{ff53}\u{ff54}", "\u{ff4c}\u{ff56}\u{ff48}.me", "lv\u{ad}h.me",
        // 개발자가 흔히 쓰는 이름
        "host.docker.internal", "myapp.test", "printer.local", "nonexistent-single-label-xyz",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    v.push(host.clone());
    v.push(format!("{host}.local"));
    v
}

fn resolve_mode(args: &[String]) {
    let names = if args.is_empty() { default_names() } else { args.to_vec() };
    for n in names {
        let (r, ms) = resolve(&n, 80);
        let shown = r.map(|v| v.iter().map(|a| a.ip().to_string()).collect::<Vec<_>>());
        println!("RESOLVE {:<32} -> {:?} ({ms}ms)", format!("{n:?}"), shown);
    }
}

fn order_mode(port: u16) {
    let (r, rms) = resolve("localhost", port);
    let addrs = r.unwrap_or_default();
    println!("ORDER resolve localhost -> {:?} ({rms}ms)", addrs);
    let t = Instant::now();
    for a in &addrs {
        let s = Instant::now();
        match TcpStream::connect_timeout(a, Duration::from_secs(10)) {
            Ok(k) => {
                println!("ORDER try {a} -> OK peer={:?} ({}ms)", k.peer_addr().ok(), s.elapsed().as_millis());
                break;
            }
            Err(e) => println!("ORDER try {a} -> ERR {} ({}ms)", e.raw_os_error().unwrap_or(0), s.elapsed().as_millis()),
        }
    }
    println!("ORDER total {}ms", t.elapsed().as_millis());
}

fn addrs_mode(port: u16) {
    let host = std::env::var("COMPUTERNAME").unwrap_or_default();
    let mut list: Vec<SocketAddr> = vec![
        format!("0.0.0.0:{port}").parse().unwrap(),
        format!("[::]:{port}").parse().unwrap(),
        format!("[::ffff:127.0.0.1]:{port}").parse().unwrap(),
        format!("127.0.0.2:{port}").parse().unwrap(),
    ];
    if let (Ok(v), _) = resolve(&host, port) {
        list.extend(v);
    }
    for a in list {
        let s = Instant::now();
        let r = TcpStream::connect_timeout(&a, Duration::from_secs(3));
        println!(
            "ADDR {a:<40} -> {} ({}ms)",
            match r {
                Ok(k) => format!("OK peer={:?}", k.peer_addr().ok()),
                Err(e) => format!("ERR {}", e.raw_os_error().unwrap_or(0)),
            },
            s.elapsed().as_millis()
        );
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    match a.get(1).map(String::as_str) {
        Some("resolve") => resolve_mode(&a[2..]),
        Some("order") => order_mode(a[2].parse().unwrap()),
        Some("addrs") => addrs_mode(a[2].parse().unwrap()),
        _ => eprintln!("usage: resolve [names..] | order <port> | addrs <port>"),
    }
}
