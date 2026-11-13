// [CORE-1 검토] 실측: Windows 소켓 바인딩. 표준 라이브러리 + ws2_32 FFI만 쓴다. 127.0.0.1·::1만 쓴다.
// 실행: node scripts/probe/core1-review/run-bind.mjs
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::windows::io::FromRawSocket;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[link(name = "ws2_32")]
extern "system" {
    fn socket(af: i32, ty: i32, proto: i32) -> usize;
    fn setsockopt(s: usize, level: i32, name: i32, val: *const i8, len: i32) -> i32;
    fn bind(s: usize, addr: *const u8, len: i32) -> i32;
    fn listen(s: usize, backlog: i32) -> i32;
    fn closesocket(s: usize) -> i32;
    fn WSAGetLastError() -> i32;
}
const SOL_SOCKET: i32 = 0xffff;
const SO_REUSEADDR: i32 = 4;
const SO_EXCLUSIVEADDRUSE: i32 = !4;

#[derive(Clone, Copy, Debug)]
enum Opt { Plain, Reuse, Exclusive }

// 옵션을 준 원시 소켓으로 바인딩·listen 한다
fn raw_listen(addr: SocketAddr, opt: Opt) -> Result<TcpListener, i32> {
    let _ = TcpListener::bind("127.0.0.1:0"); // WSAStartup을 std가 하도록
    unsafe {
        let (af, buf): (i32, Vec<u8>) = match addr {
            SocketAddr::V4(a) => {
                let mut b = vec![0u8; 16];
                b[0..2].copy_from_slice(&2u16.to_le_bytes());
                b[2..4].copy_from_slice(&a.port().to_be_bytes());
                b[4..8].copy_from_slice(&a.ip().octets());
                (2, b)
            }
            SocketAddr::V6(a) => {
                let mut b = vec![0u8; 28];
                b[0..2].copy_from_slice(&23u16.to_le_bytes());
                b[2..4].copy_from_slice(&a.port().to_be_bytes());
                b[8..24].copy_from_slice(&a.ip().octets());
                (23, b)
            }
        };
        let s = socket(af, 1, 6);
        let one: i32 = 1;
        match opt {
            Opt::Plain => {}
            Opt::Reuse => { setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one as *const i32 as *const i8, 4); }
            Opt::Exclusive => { setsockopt(s, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, &one as *const i32 as *const i8, 4); }
        }
        if bind(s, buf.as_ptr(), buf.len() as i32) != 0 {
            let e = WSAGetLastError();
            closesocket(s);
            return Err(e);
        }
        if listen(s, 128) != 0 {
            let e = WSAGetLastError();
            closesocket(s);
            return Err(e);
        }
        Ok(TcpListener::from_raw_socket(s as _))
    }
}

// 리스너가 받은 연결 수를 센다(받으면 이름을 한 줄 보낸다)
fn serve(l: TcpListener, name: &'static str) -> Arc<AtomicUsize> {
    let n = Arc::new(AtomicUsize::new(0));
    let n2 = n.clone();
    std::thread::spawn(move || {
        for c in l.incoming() {
            if let Ok(mut c) = c {
                n2.fetch_add(1, Ordering::SeqCst);
                let _ = c.write_all(format!("{name}\n").as_bytes());
            }
        }
    });
    n
}

fn who(addr: SocketAddr) -> String {
    match TcpStream::connect_timeout(&addr, Duration::from_millis(500)) {
        Ok(mut s) => {
            let _ = s.set_read_timeout(Some(Duration::from_millis(500)));
            let mut b = [0u8; 32];
            let n = s.read(&mut b).unwrap_or(0);
            String::from_utf8_lossy(&b[..n]).trim().to_string()
        }
        Err(e) => format!("connect-err {}", e.raw_os_error().unwrap_or(-1)),
    }
}

fn free_port() -> u16 {
    for _ in 0..200 {
        let p = 20000 + (std::process::id() as u16 ^ (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos() as u16)) % 20000;
        let a = TcpListener::bind(("127.0.0.1", p));
        let b = TcpListener::bind(("::1", p));
        if a.is_ok() && b.is_ok() { return p; }
    }
    panic!("no port");
}

fn hijack(case: &str, ip: &str, victim: Opt, attacker: Opt) {
    let p = free_port();
    let addr: SocketAddr = format!("{}:{p}", if ip.contains(':') { format!("[{ip}]") } else { ip.to_string() }).parse().unwrap();
    let v = raw_listen(addr, victim).expect("victim bind");
    let _vn = serve(v, "VICTIM");
    let a = raw_listen(addr, attacker);
    match a {
        Err(e) => println!("{case}: victim={victim:?} attacker={attacker:?} {addr} → 공격자 bind 실패 WSA {e}; 연결 응답={}", who(addr)),
        Ok(l) => {
            let _an = serve(l, "ATTACKER");
            let mut got = vec![];
            for _ in 0..6 { got.push(who(addr)); }
            println!("{case}: victim={victim:?} attacker={attacker:?} {addr} → 공격자 bind 성공; 연결 6번 응답={got:?}");
        }
    }
}

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "all".into());
    if mode == "all" || mode == "hijack" {
        // H1: 우리(std bind와 같은 Plain)가 먼저, 남이 SO_REUSEADDR로 같은 주소·포트
        hijack("H1", "127.0.0.1", Opt::Plain, Opt::Reuse);
        hijack("H2", "::1", Opt::Plain, Opt::Reuse);
        // H3: 긍정 대조 — 남이 옵션 없이
        hijack("H3", "127.0.0.1", Opt::Plain, Opt::Plain);
        // H4: 우리가 SO_EXCLUSIVEADDRUSE
        hijack("H4", "127.0.0.1", Opt::Exclusive, Opt::Reuse);
        // H5: 우리가 SO_REUSEADDR(예: tokio TcpSocket::set_reuseaddr(true)), 남도 SO_REUSEADDR
        hijack("H5", "127.0.0.1", Opt::Reuse, Opt::Reuse);
        // H6: 우리가 SO_REUSEADDR, 남은 옵션 없이
        hijack("H6", "127.0.0.1", Opt::Reuse, Opt::Plain);
        // H7: 남이 먼저 SO_REUSEADDR로 잡아 둔 뒤 우리가 std bind
        let p = free_port();
        let addr: SocketAddr = format!("127.0.0.1:{p}").parse().unwrap();
        let a = raw_listen(addr, Opt::Reuse).expect("attacker");
        let _an = serve(a, "ATTACKER");
        match TcpListener::bind(addr) {
            Ok(v) => { let _ = serve(v, "VICTIM"); let got: Vec<_> = (0..6).map(|_| who(addr)).collect(); println!("H7: 남 Reuse 먼저, 우리 std bind {addr} → 성공; 응답={got:?}"); }
            Err(e) => println!("H7: 남 Reuse 먼저, 우리 std bind {addr} → 실패 {} ({e})", e.raw_os_error().unwrap_or(-1)),
        }
    }
    if mode == "all" || mode == "zero" {
        // Z1: --port 0이면 두 주소가 서로 다른 포트를 받는다
        let a = TcpListener::bind("127.0.0.1:0").unwrap();
        let b = TcpListener::bind("[::1]:0").unwrap();
        println!("Z1: bind 127.0.0.1:0 → {}, bind [::1]:0 → {} (같은 포트? {})", a.local_addr().unwrap(), b.local_addr().unwrap(), a.local_addr().unwrap().port() == b.local_addr().unwrap().port());
    }
    if mode == "all" || mode == "half" {
        // B1: 남이 [::1]:P를 잡은 상태에서 127.0.0.1:P 먼저 열고 ::1 실패 → 그 사이 127.0.0.1:P가 연결을 받는가, 닫은 뒤에는?
        let p = free_port();
        let other = TcpListener::bind(("::1", p)).unwrap();
        let _on = serve(other, "OTHER");
        let v4 = TcpListener::bind(("127.0.0.1", p)).unwrap();
        let addr4: SocketAddr = format!("127.0.0.1:{p}").parse().unwrap();
        // 아직 accept 하지 않는 동안 클라이언트 연결이 성립하는가(백로그)
        let early = TcpStream::connect_timeout(&addr4, Duration::from_millis(500));
        let r6 = TcpListener::bind(("::1", p));
        println!("B1: 127.0.0.1:{p} 연 뒤 ::1 bind → {:?}; 그 사이 127.0.0.1 연결 성립={}", r6.as_ref().map(|_| "ok").map_err(|e| e.raw_os_error()), early.is_ok());
        let mut early = early.ok();
        drop(v4);
        let mut b = [0u8; 8];
        let after_drop = early.as_mut().map(|s| { let _ = s.set_read_timeout(Some(Duration::from_millis(500))); match s.read(&mut b) { Ok(n) => format!("read {n}"), Err(e) => format!("err {}", e.raw_os_error().unwrap_or(-1)) } });
        println!("B1: 127.0.0.1 리스너를 닫은 뒤 — 그 사이 성립한 연결={after_drop:?}, 새 연결={}", who(addr4));
        // B2: 반대 순서 — ::1 먼저 시도해 실패하면 127.0.0.1은 열지 않음
        let r = TcpListener::bind(("::1", p));
        println!("B2: ::1 먼저 bind → {:?}; 127.0.0.1:{p} 연결={}", r.as_ref().map(|_| "ok").map_err(|e| e.raw_os_error()), who(addr4));
        // B3: 예약 범위(50000~50059) 포트 오류 코드
        let e = TcpListener::bind(("127.0.0.1", 50001)).err().map(|e| (e.raw_os_error(), e.to_string()));
        println!("B3: 예약 포트 127.0.0.1:50001 bind → {e:?}");
    }
    if mode == "all" || mode == "parse" {
        // P1: --port 값 문자열을 u16으로 해석하면
        for s in ["8080", "+8080", "08080", "0", "65535", "65536", "-1", " 8080", "8080 ", "8080\n", "0x1f90", "8_080", "８０８０", "٨٠٨٠", "", "1e3"] {
            println!("P1: {:?}.parse::<u16>() → {:?}", s, s.parse::<u16>().map_err(|e| e.to_string()));
        }
    }
}
