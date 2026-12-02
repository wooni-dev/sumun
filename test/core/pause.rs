// [CORE-5] 기록 멈춤(Q4 (나) — 기록만 멈추고 중계는 계속)과 평문 줄을 요청 받자마자 만들기(N2 (다)) — 새 동작
// (core5-cases.md V3 (a)~(f), 결정 N1 (가) 시작 시점 기준·N2 (다)·N7 (가))
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io::{self, Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use sumun::core::dest::Net;
use sumun::core::flow::{Flow, FlowLog};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_net, Limits};

struct Proxy {
    port: u16,
    log: Arc<FlowLog>,
}

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0)
}

fn pick(i: u32) -> u16 {
    20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16
}

// 해석기 주입: rebind.test만 127.0.0.1로, 그 밖 이름은 없음
fn proxy() -> Proxy {
    let resolve = Arc::new(|name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        if name == "rebind.test" {
            return Ok(vec![SocketAddr::new(IpAddr::from([127, 0, 0, 1]), port)]);
        }
        Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름"))
    });
    let net = Net { resolve, own_ips: Arc::new(|| Vec::<IpAddr>::new()) };
    let limits = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(10) };
    for i in 0..200u32 {
        if let Ok(b) = bind_both(pick(i)) {
            let port = b.v4.local_addr().map(|a| a.port()).unwrap_or(0);
            let log = Arc::new(FlowLog::new());
            serve_net(b, log.clone(), limits, net.clone());
            return Proxy { port, log };
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn dest_listener() -> TcpListener {
    for i in 0..200u32 {
        if let Ok(l) = TcpListener::bind(("127.0.0.1", pick(i + 1000))) {
            return l;
        }
    }
    panic!("목적지 포트를 찾지 못함");
}

// [INFRA-39] 닫힌 포트: bind만 하고 listen하지 않은 소켓을 시험 끝까지 들고 있는다 —
// 들고 있는 동안 다른 프로세스가 같은 포트를 열 수 없고(병렬 실행 흔들림 — query.rs n10과 같은 모양), 연결은 거절된다
fn closed_port() -> (u16, socket2::Socket) {
    let s = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None).unwrap_or_else(|e| panic!("소켓: {e}"));
    s.bind(&SocketAddr::from(([127, 0, 0, 1], 0)).into()).unwrap_or_else(|e| panic!("bind: {e}"));
    let port = s.local_addr().ok().and_then(|a| a.as_socket()).map(|a| a.port()).unwrap_or(0);
    (port, s)
}

// 머리(\r\n\r\n까지)를 읽고 (경로, Content-Length, 머리 뒤에 이미 읽은 바이트)
fn read_head(k: &mut TcpStream) -> Option<(String, u64, Vec<u8>)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    let _ = k.set_read_timeout(Some(Duration::from_secs(10)));
    loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..i]).to_string();
            let path = head.split(' ').nth(1).unwrap_or("").to_string();
            let cl = head
                .lines()
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<u64>().unwrap_or(0)))
                .unwrap_or(0);
            return Some((path, cl, buf[i + 4..].to_vec()));
        }
        match k.read(&mut chunk) {
            Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
            _ => return None,
        }
    }
}

// 목적지: 머리를 받으면 경로를 알리고, delay 뒤 200 ok
fn dest_slow(delay: Duration) -> (u16, Receiver<String>) {
    let l = dest_listener();
    let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for k in l.incoming().flatten() {
            let tx: Sender<String> = tx.clone();
            thread::spawn(move || {
                let mut k = k;
                if let Some((path, _, _)) = read_head(&mut k) {
                    let _ = tx.send(path);
                    thread::sleep(delay);
                    let _ = k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
                }
            });
        }
    });
    (port, rx)
}

// 목적지: 몸을 Content-Length만큼 읽어 (경로, 길이, 바이트 합)을 남기고 200
fn dest_sink() -> (u16, Arc<Mutex<Vec<(String, u64, u64)>>>) {
    let l = dest_listener();
    let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
    let got = Arc::new(Mutex::new(Vec::new()));
    let g2 = got.clone();
    thread::spawn(move || {
        for k in l.incoming().flatten() {
            let g = g2.clone();
            thread::spawn(move || {
                let mut k = k;
                let Some((path, cl, pre)) = read_head(&mut k) else { return };
                let mut len = pre.len() as u64;
                let mut sum: u64 = pre.iter().map(|&b| b as u64).sum();
                let mut chunk = [0u8; 16 * 1024];
                while len < cl {
                    match k.read(&mut chunk) {
                        Ok(n) if n > 0 => {
                            len += n as u64;
                            sum += chunk[..n].iter().map(|&b| b as u64).sum::<u64>();
                        }
                        _ => break,
                    }
                }
                if let Ok(mut v) = g.lock() {
                    v.push((path, len, sum));
                }
                let _ = k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
            });
        }
    });
    (port, got)
}

// 목적지: 받은 바이트를 그대로 돌려줌(터널용)
fn dest_echo() -> u16 {
    let l = dest_listener();
    let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
    thread::spawn(move || {
        for k in l.incoming().flatten() {
            thread::spawn(move || {
                let mut k = k;
                let mut chunk = [0u8; 4096];
                loop {
                    match k.read(&mut chunk) {
                        Ok(n) if n > 0 => {
                            if k.write_all(&chunk[..n]).is_err() {
                                break;
                            }
                        }
                        _ => break,
                    }
                }
            });
        }
    });
    port
}

// 원문을 보내고 응답 전체(닫힐 때까지)를 읽는다
fn send(port: u16, raw: &[u8]) -> String {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    let _ = s.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = s.write_all(raw);
    let mut out = Vec::new();
    let _ = s.read_to_end(&mut out);
    String::from_utf8_lossy(&out).to_string()
}

fn code(resp: &str) -> u16 {
    resp.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
}

fn get(dport: u16, path: &str) -> Vec<u8> {
    format!("GET http://127.0.0.1:{dport}{path} HTTP/1.1\r\nHost: 127.0.0.1:{dport}\r\n\r\n").into_bytes()
}

fn rows(p: &Proxy) -> Vec<Flow> {
    p.log.since(0)
}

fn rows_ending(p: &Proxy, path: &str) -> Vec<Flow> {
    rows(p).into_iter().filter(|f| f.url.ends_with(path)).collect()
}

fn wait_until(ms: u64, mut f: impl FnMut() -> bool) -> bool {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        if f() {
            return true;
        }
        thread::sleep(Duration::from_millis(20));
    }
    f()
}

// 기록 목록 단위: 멈춘 동안 새 줄은 생기지 않고, 이미 있는 줄의 갱신은 된다. 재개하면 다시 쌓이고 멈추기 전 줄은 남는다
#[test]
fn flowlog_pause_skips_new_rows_but_updates_existing_rows() {
    let log = FlowLog::new();
    assert_eq!(log.paused(), false, "처음에는 기록 중(N7)");
    let a = log.start("CONNECT", "a.test:443");
    let r0 = log.changed_since(0).iter().map(|f| f.rev).max().unwrap_or(0);

    log.set_paused(true);
    assert_eq!(log.paused(), true, "set_paused(true) 뒤 멈춤");
    let b = log.start("CONNECT", "b.test:443");
    let c = log.push("GET", "http://c.test/", Some(200), None);
    let d = log.push_with("GET", "http://d.test/", None, Some("rebind"), None, Some("127.0.0.1"));
    log.set_result(b, Some(200), None);
    log.set_size(c, 1, 1, 1);
    assert_eq!(log.since(0).len(), 1, "멈춘 동안 새 줄 0(긍정 전제: 멈추기 전 줄 1개)");
    let _ = d;

    // 멈추기 전에 시작한 줄은 끝까지 채운다(N1 (가))
    log.set_result(a, Some(200), None);
    log.set_size(a, 5, 7, 9);
    let changed = log.changed_since(r0);
    assert_eq!(changed.len(), 1, "멈춘 동안에도 기존 줄 갱신은 창에 보임");
    assert_eq!((changed[0].id, changed[0].status, changed[0].up, changed[0].down), (a, Some(200), Some(5), Some(7)));

    log.set_paused(false);
    assert_eq!(log.paused(), false, "set_paused(false) 뒤 기록 중");
    let r1 = changed[0].rev;
    let e = log.push("GET", "http://e.test/", Some(200), None);
    let after = log.changed_since(r1);
    assert_eq!(after.iter().map(|f| f.url.as_str()).collect::<Vec<_>>(), vec!["http://e.test/"], "재개 뒤 새 줄이 커서 뒤로 보임");
    assert_eq!(after[0].id > a, true, "새 id는 이전 id보다 큼");
    assert_eq!(log.since(0).len(), 2, "멈추기 전 줄은 남음(멈춤 ≠ 지우기)");
    let _ = e;
}

// V3 (a)·(c): 멈추기 전에 시작한 평문 요청은 끝나면 1줄(200), 멈춘 동안 시작한 요청은 재개 뒤 끝나도 0줄
#[test]
fn v3a_v3c_started_before_pause_is_recorded_started_during_pause_is_not() {
    let p = proxy();
    let (dport, got) = dest_slow(Duration::from_millis(1500));
    let port = p.port;
    let a = thread::spawn(move || send(port, &get(dport, "/v3a")));
    assert_eq!(got.recv_timeout(Duration::from_secs(5)).ok().as_deref(), Some("/v3a"), "목적지가 /v3a를 받음");
    p.log.set_paused(true);
    let b = thread::spawn(move || send(port, &get(dport, "/v3c")));
    assert_eq!(got.recv_timeout(Duration::from_secs(5)).ok().as_deref(), Some("/v3c"), "멈춘 동안에도 중계(/v3c)");
    p.log.set_paused(false);
    let ra = a.join().unwrap_or_default();
    let rb = b.join().unwrap_or_default();
    assert_eq!((code(&ra), code(&rb)), (200, 200), "두 요청 모두 200");
    thread::sleep(Duration::from_millis(200));
    let va = rows_ending(&p, "/v3a");
    assert_eq!(va.len(), 1, "멈추기 전에 시작한 요청 1줄");
    assert_eq!(va[0].status, Some(200), "멈춘 동안 끝났어도 결과가 채워짐");
    assert_eq!(rows_ending(&p, "/v3c").len(), 0, "멈춘 동안 시작한 요청 0줄");
}

// V3 (b): 멈추기 전에 열린 터널은 멈춘 뒤 끝나도 크기·시간이 채워지고, 멈춘 동안 연 터널은 줄이 없다
#[test]
fn v3b_tunnel_opened_before_pause_gets_size_tunnel_during_pause_has_no_row() {
    let p = proxy();
    let d = dest_echo();
    let open = |port: u16| -> Option<TcpStream> {
        let mut c = TcpStream::connect(("127.0.0.1", port)).ok()?;
        let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
        c.write_all(format!("CONNECT 127.0.0.1:{d} HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").as_bytes()).ok()?;
        let mut buf = Vec::new();
        let mut b = [0u8; 1];
        while !buf.ends_with(b"\r\n\r\n") {
            if c.read(&mut b).ok()? == 0 {
                return None;
            }
            buf.push(b[0]);
        }
        String::from_utf8_lossy(&buf).contains(" 200 ").then_some(c)
    };
    let echo = |c: &mut TcpStream, msg: &[u8]| -> bool {
        let mut back = vec![0u8; msg.len()];
        c.write_all(msg).is_ok() && c.read_exact(&mut back).is_ok() && back == msg
    };
    let c1 = open(p.port);
    assert_eq!(c1.is_some(), true, "터널 1 열림");
    let mut c1 = c1.unwrap_or_else(|| unreachable!());
    assert_eq!(wait_until(2000, || rows(&p).len() == 1 && rows(&p)[0].status == Some(200)), true, "터널 1 줄(200)");

    p.log.set_paused(true);
    assert_eq!(echo(&mut c1, b"hello"), true, "멈춘 뒤에도 터널 1 데이터가 오감");
    let _ = c1.shutdown(Shutdown::Both);
    drop(c1);
    let c2 = open(p.port);
    assert_eq!(c2.is_some(), true, "멈춘 동안에도 터널 2 열림");
    let mut c2 = c2.unwrap_or_else(|| unreachable!());
    assert_eq!(echo(&mut c2, b"x"), true, "터널 2 데이터");
    let _ = c2.shutdown(Shutdown::Both);
    drop(c2);

    assert_eq!(wait_until(3000, || rows(&p).first().is_some_and(|f| f.up.is_some())), true, "터널 1이 끝나 크기가 채워짐");
    let all = rows(&p);
    assert_eq!(all.len(), 1, "멈춘 동안 연 터널 2는 줄 0");
    assert_eq!((all[0].up, all[0].down), (Some(5), Some(5)), "터널 1 크기 = 실제 바이트");
}

// V3 (d): 멈춘 동안 거절·오류도 줄 0 — 긍정 전제: 멈추기 전에는 같은 입력마다 1줄. 응답 코드는 멈춤과 상관없이 같다
#[test]
fn v3d_rejections_and_errors_during_pause_make_no_rows() {
    let p = proxy();
    let (dport, _got) = dest_slow(Duration::from_millis(0));
    let (gone, _hold) = closed_port();
    let many: String = (0..150).map(|i| format!("X-H{i}: v\r\n")).collect();
    let inputs: Vec<(&str, Vec<u8>, u16)> = vec![
        ("bad-request", b"NOT-HTTP\r\n\r\n".to_vec(), 400),
        ("headers-too-large", format!("GET http://127.0.0.1:{dport}/ HTTP/1.1\r\nHost: 127.0.0.1:{dport}\r\n{many}\r\n").into_bytes(), 431),
        ("loop-own-port", get(p.port, "/own"), 508),
        ("loop-via", format!("GET http://127.0.0.1:{dport}/via HTTP/1.1\r\nHost: 127.0.0.1:{dport}\r\nVia: 1.1 sumun\r\n\r\n").into_bytes(), 508),
        ("unreachable", get(gone, "/gone"), 502),
        ("rebind", format!("GET http://rebind.test:{dport}/rb HTTP/1.1\r\nHost: rebind.test:{dport}\r\n\r\n").into_bytes(), 403),
    ];
    let n0 = rows(&p).len();
    for (what, raw, want) in &inputs {
        assert_eq!(code(&send(p.port, raw)), *want, "멈추기 전 {what} 응답");
    }
    assert_eq!(wait_until(1000, || rows(&p).len() == n0 + inputs.len()), true, "긍정 전제: 멈추기 전에는 입력마다 1줄");
    let n1 = rows(&p).len();

    p.log.set_paused(true);
    for (what, raw, want) in &inputs {
        assert_eq!(code(&send(p.port, raw)), *want, "멈춘 동안 {what} 응답도 같음");
    }
    thread::sleep(Duration::from_millis(300));
    assert_eq!(rows(&p).len(), n1, "멈춘 동안 거절·오류 줄 0");
}

// V3 (e)·(f): 멈춘 동안 1MiB 업로드는 목적지가 바이트 그대로 받고 줄 0. 재개 뒤 새 요청은 줄 1개, 멈추기 전 줄은 남음
#[test]
fn v3e_v3f_relay_continues_during_pause_and_resume_records_again() {
    let p = proxy();
    let (dport, got) = dest_sink();
    assert_eq!(code(&send(p.port, &get(dport, "/before"))), 200);
    assert_eq!(wait_until(1000, || rows_ending(&p, "/before").len() == 1), true, "긍정 전제: 멈추기 전 줄 1개");
    let rev0 = rows(&p).iter().map(|f| f.rev).max().unwrap_or(0);

    p.log.set_paused(true);
    let body: Vec<u8> = (0..1_048_576u32).map(|i| (i.wrapping_mul(7) % 251) as u8).collect();
    let sum: u64 = body.iter().map(|&b| b as u64).sum();
    for i in 0..5 {
        let mut raw = format!("POST http://127.0.0.1:{dport}/up{i} HTTP/1.1\r\nHost: 127.0.0.1:{dport}\r\nContent-Length: {}\r\n\r\n", body.len()).into_bytes();
        raw.extend_from_slice(&body);
        assert_eq!(code(&send(p.port, &raw)), 200, "멈춘 동안 업로드 {i} 200");
    }
    let seen = got.lock().map(|v| v.clone()).unwrap_or_default();
    let ups: Vec<_> = seen.iter().filter(|(path, _, _)| path.starts_with("/up")).collect();
    assert_eq!(ups.len(), 5, "목적지가 업로드 5개를 받음");
    assert_eq!(ups.iter().all(|(_, len, s)| *len == body.len() as u64 && *s == sum), true, "목적지가 받은 몸 = 보낸 몸");
    thread::sleep(Duration::from_millis(200));
    assert_eq!(rows(&p).len(), 1, "멈춘 동안 줄 0");

    p.log.set_paused(false);
    assert_eq!(code(&send(p.port, &get(dport, "/after"))), 200);
    assert_eq!(wait_until(1000, || p.log.changed_since(rev0).iter().any(|f| f.url.ends_with("/after"))), true, "재개 뒤 새 줄이 1초 안에 커서 뒤로");
    assert_eq!(rows(&p).len(), 2, "멈추기 전 줄 + 재개 뒤 줄");
    assert_eq!(rows_ending(&p, "/before").len(), 1, "멈추기 전 줄은 남음");
}

// N2 (다): 평문 줄은 요청을 받자마자 생기고(결과 없음), 응답 머리가 오면 상태가 채워진다 — 몸이 끝나기 전(SSE)
#[test]
fn n2_plain_row_exists_before_response_and_gets_status_at_response_head() {
    let p = proxy();
    let (dport, got) = dest_slow(Duration::from_millis(1500));
    let port = p.port;
    let t = thread::spawn(move || send(port, &get(dport, "/slow")));
    assert_eq!(got.recv_timeout(Duration::from_secs(5)).ok().as_deref(), Some("/slow"), "목적지가 /slow를 받음");
    let early = wait_until(800, || rows_ending(&p, "/slow").first().is_some_and(|f| f.status.is_none() && f.error.is_none()));
    assert_eq!(early, true, "응답 전(목적지가 1.5초 뒤 답함)에 결과 없는 줄이 있음");
    assert_eq!(code(&t.join().unwrap_or_default()), 200);
    assert_eq!(wait_until(1000, || rows_ending(&p, "/slow").first().is_some_and(|f| f.status == Some(200))), true, "끝나면 200");
    assert_eq!(rows_ending(&p, "/slow").len(), 1, "같은 줄을 채움(줄 1개)");

    // SSE: 머리와 첫 데이터 뒤 열린 채 — 열린 동안 200 줄
    let l = dest_listener();
    let sport = l.local_addr().map(|a| a.port()).unwrap_or(0);
    let (close_tx, close_rx) = mpsc::channel::<()>();
    thread::spawn(move || {
        if let Some(Ok(mut k)) = l.incoming().next() {
            if read_head(&mut k).is_some() {
                let _ = k.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\ndata: 1\n\n");
                let _ = close_rx.recv_timeout(Duration::from_secs(10));
            }
        }
    });
    let mut c = TcpStream::connect(("127.0.0.1", p.port)).unwrap_or_else(|_| unreachable!());
    let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = c.write_all(&get(sport, "/sse"));
    let mut seen = Vec::new();
    let mut b = [0u8; 256];
    while !String::from_utf8_lossy(&seen).contains("data: 1") {
        match c.read(&mut b) {
            Ok(n) if n > 0 => seen.extend_from_slice(&b[..n]),
            _ => break,
        }
    }
    assert_eq!(String::from_utf8_lossy(&seen).contains("data: 1"), true, "전제: 클라이언트가 SSE 첫 데이터를 받음");
    let open = wait_until(1000, || rows_ending(&p, "/sse").first().is_some_and(|f| f.status == Some(200)));
    assert_eq!(open, true, "SSE가 열린 동안 1초 안에 200 줄");
    let _ = close_tx.send(());
}
