// [CORE-5b] 프록시가 보낸 코드 기록(N10·P3), 필터로 이어 받기(N15·V12·V17) — 새 동작
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::collections::HashSet;
use std::io::{self, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use sumun::core::dest::Net;
use sumun::core::filter::Filter;
use sumun::core::flow::{Flow, FlowLog, WINDOW_BYTES, WINDOW_ROWS};
use sumun::core::listen::bind_both;
use sumun::core::relay::{serve_net, Limits};

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0)
}

fn pick(i: u32) -> u16 {
    20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16
}

fn proxy() -> (u16, Arc<FlowLog>) {
    let resolve = Arc::new(|name: &str, port: u16| -> io::Result<Vec<SocketAddr>> {
        if name == "rebind.test" {
            return Ok(vec![SocketAddr::new(IpAddr::from([127, 0, 0, 1]), port)]);
        }
        Err(io::Error::new(io::ErrorKind::NotFound, "없는 이름"))
    });
    let net = Net { resolve, own_ips: Arc::new(|| Vec::<IpAddr>::new()) };
    let limits = Limits { max_conns: 100, head_total: Duration::from_secs(5), connect_total: Duration::from_secs(2), response_head: Duration::from_secs(5) };
    for i in 0..200u32 {
        if let Ok(b) = bind_both(pick(i)) {
            let port = b.v4.local_addr().map(|a| a.port()).unwrap_or(0);
            let log = Arc::new(FlowLog::new());
            serve_net(b, log.clone(), limits, net.clone());
            return (port, log);
        }
    }
    panic!("빈 포트를 찾지 못함");
}

// 목적지: 머리를 받으면 200 ok
fn dest_ok() -> u16 {
    let l = (0..200u32).find_map(|i| TcpListener::bind(("127.0.0.1", pick(i + 1000))).ok()).unwrap_or_else(|| panic!("목적지 포트"));
    let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
    thread::spawn(move || {
        for k in l.incoming().flatten() {
            thread::spawn(move || {
                let mut k = k;
                let mut buf = Vec::new();
                let mut b = [0u8; 4096];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    match k.read(&mut b) {
                        Ok(n) if n > 0 => buf.extend_from_slice(&b[..n]),
                        _ => return,
                    }
                }
                let _ = k.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
            });
        }
    });
    port
}

// [INFRA-39] 닫힌 포트: bind만 하고 listen하지 않은 소켓을 시험 끝까지 들고 있는다 —
// 들고 있는 동안 다른 프로세스가 같은 포트를 열 수 없고(병렬 실행 흔들림 n10), 연결은 거절된다
fn closed_port() -> (u16, socket2::Socket) {
    let s = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None).unwrap_or_else(|e| panic!("소켓: {e}"));
    s.bind(&SocketAddr::from(([127, 0, 0, 1], 0)).into()).unwrap_or_else(|e| panic!("bind: {e}"));
    let port = s.local_addr().ok().and_then(|a| a.as_socket()).map(|a| a.port()).unwrap_or(0);
    (port, s)
}

fn send(port: u16, raw: &[u8]) -> u16 {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else { return 0 };
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = s.write_all(raw);
    let mut out = Vec::new();
    let _ = s.read_to_end(&mut out);
    String::from_utf8_lossy(&out).split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
}

fn all() -> Filter {
    Filter::new("", &[], &[]).unwrap_or_default()
}

// 이어 받기: after를 마지막 rev로 바꿔 가며 빈 목록이 올 때까지
fn drain(log: &FlowLog, f: &Filter, rows: usize, bytes: usize) -> Vec<Vec<Flow>> {
    let mut pages = Vec::new();
    let mut after = 0;
    for _ in 0..10_000 {
        let page = log.query(f, after, rows, bytes);
        if page.is_empty() {
            break;
        }
        after = page.iter().map(|x| x.rev).max().unwrap_or(after);
        pages.push(page);
    }
    pages
}

// N10·P3: 프록시가 직접 보낸 응답 코드가 기록의 local에 남고, 목적지 응답은 status에 — 상태 필터는 둘 다 본다
#[test]
fn n10_proxy_sent_codes_are_recorded_as_local_and_filterable() {
    let (port, log) = proxy();
    let d = dest_ok();
    let (gone, _hold) = closed_port();
    let many: String = (0..150).map(|i| format!("X-H{i}: v\r\n")).collect();
    let cases: Vec<(&str, Vec<u8>, u16)> = vec![
        ("ok", format!("GET http://127.0.0.1:{d}/ok HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n\r\n").into_bytes(), 200),
        ("bad", b"NOT-HTTP\r\n\r\n".to_vec(), 400),
        ("origin", b"GET /origin HTTP/1.1\r\nHost: a\r\n\r\n".to_vec(), 400),
        ("large", format!("GET http://127.0.0.1:{d}/large HTTP/1.1\r\nHost: 127.0.0.1:{d}\r\n{many}\r\n").into_bytes(), 431),
        ("rebind", format!("GET http://rebind.test:{d}/rb HTTP/1.1\r\nHost: rebind.test:{d}\r\n\r\n").into_bytes(), 403),
        ("loop", format!("GET http://127.0.0.1:{port}/loop HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").into_bytes(), 508),
        ("gone", format!("GET http://127.0.0.1:{gone}/gone HTTP/1.1\r\nHost: 127.0.0.1:{gone}\r\n\r\n").into_bytes(), 502),
        ("tunnel-gone", format!("CONNECT 127.0.0.1:{gone} HTTP/1.1\r\nHost: 127.0.0.1:{gone}\r\n\r\n").into_bytes(), 502),
    ];
    for (what, raw, want) in &cases {
        assert_eq!(send(port, raw), *want, "{what} 응답 코드");
    }
    thread::sleep(Duration::from_millis(300));
    let rows = log.since(0);
    assert_eq!(rows.len(), cases.len(), "요청마다 1줄");
    let by = |pred: &dyn Fn(&Flow) -> bool| rows.iter().find(|f| pred(f)).cloned();
    let ok = by(&|f| f.url.ends_with("/ok"));
    assert_eq!(ok.as_ref().map(|f| (f.status, f.local)), Some((Some(200), None)), "목적지 200은 status, local 없음");
    let expect: [(&str, &dyn Fn(&Flow) -> bool, u16); 7] = [
        ("bad", &|f: &Flow| f.error.as_deref() == Some("bad-request") && f.url.is_empty(), 400),
        ("origin", &|f: &Flow| f.url == "/origin", 400),
        ("large", &|f: &Flow| f.error.as_deref() == Some("headers-too-large"), 431),
        ("rebind", &|f: &Flow| f.url.ends_with("/rb"), 403),
        ("loop", &|f: &Flow| f.url.ends_with("/loop"), 508),
        ("gone", &|f: &Flow| f.url.ends_with("/gone"), 502),
        ("tunnel-gone", &|f: &Flow| f.method == "CONNECT", 502),
    ];
    for (what, pred, code) in expect {
        let f = by(pred);
        assert_eq!(f.as_ref().map(|f| (f.status, f.local)), Some((None, Some(code))), "{what}: 프록시가 보낸 {code}가 local에");
    }
    let s502 = Filter::new("", &[], &[502]).unwrap_or_default();
    let got: HashSet<String> = log.query(&s502, 0, WINDOW_ROWS, WINDOW_BYTES).into_iter().map(|f| f.url).collect();
    assert_eq!(got, [format!("http://127.0.0.1:{gone}/gone"), format!("127.0.0.1:{gone}")].into_iter().collect(), "502 필터 = 평문·터널의 연결 실패 두 줄");
}

// N15·V17: 한 번에 최대 500줄, rev 순, 이어 받으면 중복·누락 없이 모두(갱신된 줄은 새 rev로 다시 옴)
#[test]
fn n15_v17_query_caps_rows_and_paging_has_no_duplicates_or_gaps() {
    assert_eq!((WINDOW_ROWS, WINDOW_BYTES), (500, 4 * 1024 * 1024), "창 상한 N15");
    let log = FlowLog::new();
    let ids: Vec<u64> = (0..1234).map(|i| log.push("GET", &format!("http://a.test/{i}"), Some(200), None)).collect();
    let pages = drain(&log, &all(), WINDOW_ROWS, WINDOW_BYTES);
    assert_eq!(pages.iter().map(Vec::len).collect::<Vec<_>>(), vec![500, 500, 234], "500·500·234");
    let flat: Vec<&Flow> = pages.iter().flatten().collect();
    assert_eq!(flat.windows(2).all(|w| w[0].rev < w[1].rev), true, "rev 순");
    let seen: HashSet<u64> = flat.iter().map(|f| f.id).collect();
    assert_eq!((seen.len(), flat.len()), (ids.len(), ids.len()), "중복·누락 없음");

    // 마지막으로 본 뒤에 바뀐 옛 줄은 다음 이어 받기에 한 번 나온다
    let last = flat.last().map(|f| f.rev).unwrap_or(0);
    log.set_result(ids[3], Some(404), None);
    let again = log.query(&all(), last, WINDOW_ROWS, WINDOW_BYTES);
    assert_eq!(again.iter().map(|f| (f.id, f.status)).collect::<Vec<_>>(), vec![(ids[3], Some(404))], "바뀐 줄만 다시");
}

// N15: 줄이 커도 한 번의 응답은 대략 4MiB까지(적어도 1줄)
#[test]
fn n15_query_caps_bytes() {
    let log = FlowLog::new();
    let big = "x".repeat(64 * 1024);
    for i in 0..100 {
        log.push("GET", &format!("http://a.test/{i}/{big}"), Some(200), None);
    }
    let pages = drain(&log, &all(), WINDOW_ROWS, WINDOW_BYTES);
    let first = pages.first().map(Vec::len).unwrap_or(0);
    assert_eq!((1..=64).contains(&first), true, "첫 응답 {first}줄 — 64KiB 줄은 4MiB에 64줄까지");
    assert_eq!(pages.iter().map(Vec::len).sum::<usize>(), 100, "이어 받으면 100줄 모두");
    let tiny = log.query(&all(), 0, WINDOW_ROWS, 1);
    assert_eq!(tiny.len(), 1, "상한보다 큰 줄도 적어도 1줄은 보냄(멈추지 않음)");
}

// V12·V17: 필터를 건 이어 받기도 중복·누락 없고, 필터는 보기만 바꾼다(풀면 그대로)
#[test]
fn v12_v17_filtered_paging_and_filter_only_changes_the_view() {
    let log = FlowLog::new();
    for i in 0..10_000 {
        let h = if i % 2 == 0 { "a.test" } else { "b.test" };
        log.push(if i % 3 == 0 { "POST" } else { "GET" }, &format!("http://{h}/{i}"), Some(200), None);
    }
    let fa = Filter::new("a.test", &[], &[]).unwrap_or_default();
    let pages = drain(&log, &fa, 100, WINDOW_BYTES);
    assert_eq!(pages.iter().all(|p| p.len() <= 100), true, "한 번에 100줄 이하");
    let flat: Vec<&Flow> = pages.iter().flatten().collect();
    assert_eq!(flat.len(), 5000, "a.test 줄 5,000개");
    assert_eq!(flat.iter().all(|f| f.url.starts_with("http://a.test/")), true, "a.test만");
    assert_eq!(flat.iter().map(|f| f.id).collect::<HashSet<_>>().len(), 5000, "중복 없음");
    let first = log.query(&all(), 0, WINDOW_ROWS, WINDOW_BYTES);
    assert_eq!(first.len(), 500, "10,000줄이어도 한 번에 500줄(V12 — 잠금 안 복사는 한 쪽만큼)");
    assert_eq!(log.since(0).len(), 10_000, "필터·조회 뒤에도 기록 10,000줄 그대로");
}
