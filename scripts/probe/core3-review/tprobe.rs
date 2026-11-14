// CORE-3 보안 검토 실험(별도 크레이트에서만 빌드). 표준 라이브러리 + httparse 1.10.1 + kernel32 FFI(메모리 읽기).
// 모드: parse | refused | backlog | coalesce | halfclose | rst | threads <N>
// 127.0.0.1·::1의 임시 포트만 쓴다. 시스템 설정을 바꾸지 않는다.
use std::io::{ErrorKind, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::thread;
use std::time::{Duration, Instant};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str).unwrap_or("") {
        "parse" => parse(),
        "refused" => refused(),
        "backlog" => backlog(),
        "coalesce" => coalesce(),
        "halfclose" => halfclose(),
        "rst" => rst(),
        "threads" => threads(args.get(2).and_then(|s| s.parse().ok()).unwrap_or(1000)),
        m => eprintln!("모드 없음: {m}"),
    }
}

// 1) CONNECT 대상 모양: httparse가 통과시키는가, std가 (host, port)로 해석하는가
fn parse() {
    let targets = [
        "example.com:443", "EXAMPLE.COM:443", "example.com", "example.com:", "example.com:0", "example.com:65536",
        "example.com:+443", "example.com:0443", "example.com:443/path", "http://example.com:443", "example.com:443:443",
        ":443", "user@example.com:443", "[::1]:443", "::1:443", "[::1]", "[::1%25eth0]:443", "[::ffff:127.0.0.1]:443",
        "127.1:443", "0.0.0.0:443", "<svg/onload=alert(1)>:443", "exa%00mple.com:443", "exa mple.com:443",
        "例え.jp:443", "xn--r8jz45g.jp:443", "localhost.:443", "a.localhost:443", "*:443",
    ];
    for t in targets {
        let req = format!("CONNECT {t} HTTP/1.1\r\nHost: {t}\r\n\r\n");
        let mut hs = [httparse::EMPTY_HEADER; 8];
        let mut r = httparse::Request::new(&mut hs);
        let p = match r.parse(req.as_bytes()) {
            Ok(httparse::Status::Complete(_)) => format!("통과 path={:?}", r.path.unwrap_or("")),
            Ok(httparse::Status::Partial) => "Partial".into(),
            Err(e) => format!("거부({e})"),
        };
        // 문자열 "host:port" 그대로 ToSocketAddrs (IP 리터럴만 보도록 DNS를 피하려고 IP 모양만 해석 결과 표시)
        let s = match t.parse::<SocketAddr>() {
            Ok(a) => format!("SocketAddr={a}"),
            Err(_) => "SocketAddr 아님".into(),
        };
        println!("PARSE {t:<28} | httparse {p} | {s}");
    }
    // 메서드 대소문자
    for m in ["connect", "Connect", "CONNECT"] {
        let req = format!("{m} example.com:443 HTTP/1.1\r\n\r\n");
        let mut hs = [httparse::EMPTY_HEADER; 4];
        let mut r = httparse::Request::new(&mut hs);
        println!("METHOD {m:<8} | {:?} method={:?}", r.parse(req.as_bytes()).map(|s| s.is_complete()), r.method);
    }
    // (host, port) 튜플: 괄호 있는 IPv6는?
    for h in ["::1", "[::1]", "127.0.0.1", "::ffff:127.0.0.1"] {
        let r: Result<Vec<SocketAddr>, _> = (h, 443u16).to_socket_addrs().map(|a| a.collect());
        println!("TUPLE ({h:?}, 443) -> {:?}", r.map_err(|e| e.raw_os_error()));
    }
}

fn free_port() -> u16 {
    // 127.0.0.1:0에서 받은 번호(테스트용)
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn timed_connect(a: &SocketAddr, to: Duration) -> String {
    let t = Instant::now();
    let r = TcpStream::connect_timeout(a, to);
    let ms = t.elapsed().as_millis();
    match r {
        Ok(_) => format!("OK {ms}ms"),
        Err(e) => format!("Err({:?}/{:?}) {ms}ms", e.kind(), e.raw_os_error()),
    }
}

// 2) 닫힌 포트·0.0.0.0·IPv4-mapped 연결 시간과 결과
fn refused() {
    let closed = free_port();
    for a in [format!("127.0.0.1:{closed}"), format!("[::1]:{closed}")] {
        let sa: SocketAddr = a.parse().unwrap();
        println!("REFUSED {a} connect_timeout(10s): {}", timed_connect(&sa, Duration::from_secs(10)));
    }
    // localhost: 해석 순서대로 차례로 시도(::1 먼저)
    let t = Instant::now();
    let addrs: Vec<SocketAddr> = ("localhost", closed).to_socket_addrs().unwrap().collect();
    let each: Vec<String> = addrs.iter().map(|a| format!("{a}={}", timed_connect(a, Duration::from_secs(10)))).collect();
    println!("REFUSED localhost:{closed} 순서대로 {each:?} 합계 {}ms", t.elapsed().as_millis());
    // 127.0.0.1만 연 목적지를 localhost로: ::1 거절을 기다린 뒤 127.0.0.1
    let l4 = TcpListener::bind("127.0.0.1:0").unwrap();
    let p4 = l4.local_addr().unwrap().port();
    let t = Instant::now();
    let each: Vec<String> = ("localhost", p4).to_socket_addrs().unwrap().map(|a| format!("{a}={}", timed_connect(&a, Duration::from_secs(10)))).collect();
    println!("V4ONLY localhost:{p4} 순서대로 {each:?} 합계 {}ms", t.elapsed().as_millis());
    // 0.0.0.0:P, [::]:P, [::ffff:127.0.0.1]:P 로 127.0.0.1 리스너에 닿는가
    for a in [format!("0.0.0.0:{p4}"), format!("[::]:{p4}"), format!("[::ffff:127.0.0.1]:{p4}")] {
        let sa: SocketAddr = a.parse().unwrap();
        println!("SELFFORM {a} -> {}", timed_connect(&sa, Duration::from_secs(3)));
    }
    let l6 = TcpListener::bind("[::1]:0").unwrap();
    let p6 = l6.local_addr().unwrap().port();
    for a in [format!("[::]:{p6}"), format!("[::ffff:127.0.0.1]:{p6}")] {
        let sa: SocketAddr = a.parse().unwrap();
        println!("SELFFORM6 (::1만 열림) {a} -> {}", timed_connect(&sa, Duration::from_secs(3)));
    }
}

// 3) accept하지 않는 리스너: 대기열이 차면 연결이 어떻게 되는가(응답 없는 목적지 흉내)
fn backlog() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let mut keep = Vec::new();
    let (mut ok, mut timeout, mut other) = (0, 0, 0);
    let t = Instant::now();
    for i in 0..400 {
        let s = Instant::now();
        match TcpStream::connect_timeout(&a, Duration::from_millis(1500)) {
            Ok(k) => {
                ok += 1;
                keep.push(k);
            }
            Err(e) if e.kind() == ErrorKind::TimedOut => {
                timeout += 1;
                if timeout <= 2 {
                    println!("BACKLOG #{i} 시간 초과 {}ms", s.elapsed().as_millis());
                }
                if timeout >= 3 {
                    break;
                }
            }
            Err(e) => {
                other += 1;
                if other <= 3 {
                    println!("BACKLOG #{i} {:?}/{:?} {}ms", e.kind(), e.raw_os_error(), s.elapsed().as_millis());
                }
                if other >= 3 {
                    break;
                }
            }
        }
    }
    println!("BACKLOG accept 없이: 성공 {ok}, 시간 초과 {timeout}, 그 밖 {other}, 걸린 {}ms", t.elapsed().as_millis());
    drop(l);
}

// 4) CONNECT 머리와 ClientHello를 한 번에 쓰면 받는 쪽 첫 read에 둘 다 들어오는가
fn coalesce() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let head = b"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n";
    let hello: Vec<u8> = [&[0x16u8, 0x03, 0x01, 0x00, 0x40][..], &[0xAB; 0x40][..]].concat();
    let h = thread::spawn(move || {
        let mut c = TcpStream::connect(a).unwrap();
        c.set_nodelay(true).unwrap();
        let mut all = head.to_vec();
        all.extend_from_slice(&hello);
        c.write_all(&all).unwrap();
        thread::sleep(Duration::from_millis(300));
    });
    let (mut s, _) = l.accept().unwrap();
    thread::sleep(Duration::from_millis(100));
    let mut buf = [0u8; 16 * 1024];
    let n = s.read(&mut buf).unwrap();
    let mut hs = [httparse::EMPTY_HEADER; 8];
    let mut r = httparse::Request::new(&mut hs);
    let len = match r.parse(&buf[..n]) {
        Ok(httparse::Status::Complete(l)) => l,
        _ => 0,
    };
    println!("COALESCE 첫 read {n}바이트, 머리 {len}바이트, 머리 뒤 남은 {}바이트(첫 바이트 0x{:02X})", n - len, buf.get(len).copied().unwrap_or(0));
    h.join().unwrap();
}

// 5) half-close: 한쪽이 쓰기를 닫아도 반대 방향은 계속되는가 + "첫 EOF에 둘 다 닫는" 터널이면 무엇을 잃는가
fn halfclose() {
    // (a) 직접: A가 요청 보내고 shutdown(Write) → B가 EOF 본 뒤 응답 → A가 받음
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let srv = thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        let mut got = Vec::new();
        s.read_to_end(&mut got).unwrap();
        thread::sleep(Duration::from_millis(200));
        s.write_all(b"REPLY-AFTER-EOF").unwrap();
        got.len()
    });
    let mut c = TcpStream::connect(a).unwrap();
    c.write_all(b"REQUEST").unwrap();
    c.shutdown(Shutdown::Write).unwrap();
    let mut back = Vec::new();
    c.read_to_end(&mut back).unwrap();
    println!("HALFCLOSE 직접: 서버가 받은 {}바이트, 클라이언트가 EOF 뒤 받은 {:?}", srv.join().unwrap(), String::from_utf8_lossy(&back));

    // (b) 가운데 두 갈래 복사기: 한 방향이 EOF면 (naive) 양쪽 모두 shutdown(Both) vs (half) 상대 쪽 shutdown(Write)만
    for mode in ["naive", "half"] {
        let dest = TcpListener::bind("127.0.0.1:0").unwrap();
        let da = dest.local_addr().unwrap();
        let mid = TcpListener::bind("127.0.0.1:0").unwrap();
        let ma = mid.local_addr().unwrap();
        let dsrv = thread::spawn(move || {
            let (mut s, _) = dest.accept().unwrap();
            let mut got = Vec::new();
            let _ = s.read_to_end(&mut got);
            thread::sleep(Duration::from_millis(200));
            let w = s.write_all(b"REPLY-AFTER-EOF").is_ok();
            (got.len(), w)
        });
        let naive = mode == "naive";
        let msrv = thread::spawn(move || {
            let (cl, _) = mid.accept().unwrap();
            let up = TcpStream::connect(da).unwrap();
            let (mut c1, mut u1) = (cl.try_clone().unwrap(), up.try_clone().unwrap());
            let (mut c2, mut u2) = (cl, up);
            let t1 = thread::spawn(move || {
                let _ = std::io::copy(&mut c1, &mut u1);
                if naive {
                    let _ = u1.shutdown(Shutdown::Both);
                    let _ = c1.shutdown(Shutdown::Both);
                } else {
                    let _ = u1.shutdown(Shutdown::Write);
                }
            });
            let _ = std::io::copy(&mut u2, &mut c2);
            let _ = c2.shutdown(Shutdown::Write);
            t1.join().unwrap();
        });
        let mut c = TcpStream::connect(ma).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        c.write_all(b"REQUEST").unwrap();
        c.shutdown(Shutdown::Write).unwrap();
        let mut back = Vec::new();
        let r = c.read_to_end(&mut back);
        let (dgot, dw) = dsrv.join().unwrap();
        msrv.join().unwrap();
        println!(
            "HALFCLOSE 터널({mode}): 목적지가 받은 {dgot}바이트, 목적지 응답 쓰기 성공={dw}, 클라이언트가 받은 {:?}, 클라이언트 읽기 {:?}",
            String::from_utf8_lossy(&back),
            r.map(|_| "EOF").map_err(|e| e.kind())
        );
    }
}

// 6) RST: 읽지 않은 데이터가 남은 채 닫으면 상대가 무엇을 보는가
fn rst() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let mut c = TcpStream::connect(a).unwrap();
    let (s, _) = l.accept().unwrap();
    c.write_all(b"UNREAD").unwrap();
    thread::sleep(Duration::from_millis(100));
    drop(s); // 읽지 않은 6바이트가 있는 채 닫음
    thread::sleep(Duration::from_millis(100));
    let mut b = [0u8; 16];
    let r1 = c.read(&mut b);
    let w = c.write_all(b"MORE");
    println!("RST 상대가 읽지 않은 채 닫음 → read {:?}, write {:?}", r1.map_err(|e| (e.kind(), e.raw_os_error())), w.map_err(|e| (e.kind(), e.raw_os_error())));
    // 보낸 쪽이 먼저 RST를 받은 뒤 받는 쪽에 남은 데이터는?
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let mut c = TcpStream::connect(a).unwrap();
    let (mut s, _) = l.accept().unwrap();
    s.write_all(b"DATA-BEFORE-RST").unwrap();
    c.write_all(b"X").unwrap();
    thread::sleep(Duration::from_millis(100));
    drop(s); // s는 c가 보낸 X를 읽지 않았다 → RST
    thread::sleep(Duration::from_millis(100));
    let mut got = Vec::new();
    let r = c.read_to_end(&mut got);
    println!("RST 앞서 온 데이터 {:?}를 c가 읽을 수 있나 → 읽음 {:?}, 결과 {:?}", "DATA-BEFORE-RST", String::from_utf8_lossy(&got), r.map_err(|e| (e.kind(), e.raw_os_error())));
}

#[repr(C)]
#[allow(non_snake_case)]
struct Pmc {
    cb: u32,
    PageFaultCount: u32,
    PeakWorkingSetSize: usize,
    WorkingSetSize: usize,
    QuotaPeakPagedPoolUsage: usize,
    QuotaPagedPoolUsage: usize,
    QuotaPeakNonPagedPoolUsage: usize,
    QuotaNonPagedPoolUsage: usize,
    PagefileUsage: usize,
    PeakPagefileUsage: usize,
}
#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn K32GetProcessMemoryInfo(p: isize, c: *mut Pmc, cb: u32) -> i32;
}
fn mem() -> (usize, usize) {
    let mut c: Pmc = unsafe { std::mem::zeroed() };
    c.cb = std::mem::size_of::<Pmc>() as u32;
    unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) };
    (c.WorkingSetSize >> 20, c.PagefileUsage >> 20)
}

// 7) 연결마다 스레드(읽기 시간 제한 없음): 놀고 있는 연결 N개의 메모리, 그 뒤 새 연결이 바로 처리되는가
fn threads(n: usize) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let (ws0, pf0) = mem();
    thread::spawn(move || {
        for k in l.incoming() {
            let Ok(mut k) = k else { continue };
            thread::spawn(move || {
                let mut b = [0u8; 16 * 1024];
                // 한 줄 받으면 "OK" 쓰고 끝, 아니면 영원히 기다림
                if let Ok(n) = k.read(&mut b) {
                    if n > 0 {
                        let _ = k.write_all(b"OK");
                    }
                }
            });
        }
    });
    let mut idle = Vec::with_capacity(n);
    let t = Instant::now();
    for _ in 0..n {
        match TcpStream::connect(a) {
            Ok(k) => idle.push(k),
            Err(e) => {
                println!("THREADS 연결 실패 {:?}/{:?} after {}", e.kind(), e.raw_os_error(), idle.len());
                break;
            }
        }
    }
    thread::sleep(Duration::from_millis(1500));
    let (ws1, pf1) = mem();
    let s = Instant::now();
    let mut k = TcpStream::connect(a).unwrap();
    k.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    k.write_all(b"hi").unwrap();
    let mut b = [0u8; 2];
    let r = k.read_exact(&mut b);
    println!(
        "THREADS 놀고 있는 연결 {} 개(열기 {}ms): 작업 집합 {}→{}MiB, 커밋 {}→{}MiB(연결당 약 {}KiB), 새 연결 응답 {:?} {}ms",
        idle.len(),
        t.elapsed().as_millis(),
        ws0,
        ws1,
        pf0,
        pf1,
        ((pf1.saturating_sub(pf0)) << 10) / idle.len().max(1),
        r.map(|_| String::from_utf8_lossy(&b).to_string()).map_err(|e| e.kind()),
        s.elapsed().as_millis()
    );
}
