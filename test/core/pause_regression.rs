// [CORE-5] 회귀: 프록시 포트로는 기록 멈춤을 조작할 수 없다(core5-cases.md V1 — 지금도 통과해야 정상, red 대상 아님)
// 멈춤은 창의 명령으로만 바뀐다. 프록시로 들어온 `/pause` 모양 요청은 지금처럼 400(origin-form)·508(자기 포트)이다.
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

use sumun::core::flow::FlowLog;
use sumun::core::listen::bind_both;
use sumun::core::relay::serve;

fn nanos() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0)
}

fn proxy() -> (u16, Arc<FlowLog>) {
    for i in 0..200u32 {
        let p = 20000 + (std::process::id().wrapping_mul(7919).wrapping_add(i.wrapping_mul(104_729)).wrapping_add(nanos()) % 20000) as u16;
        if let Ok(b) = bind_both(p) {
            let log = Arc::new(FlowLog::new());
            serve(b, log.clone());
            return (p, log);
        }
    }
    panic!("빈 포트를 찾지 못함");
}

fn send(port: u16, raw: &str) -> u16 {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else { return 0 };
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = s.write_all(raw.as_bytes());
    let mut out = Vec::new();
    let _ = s.read_to_end(&mut out);
    String::from_utf8_lossy(&out).split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
}

#[test]
fn v1_proxy_port_cannot_pause_recording() {
    let (port, log) = proxy();
    assert_eq!(send(port, "GET /pause HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"), 400, "origin-form /pause는 400");
    assert_eq!(send(port, &format!("GET http://127.0.0.1:{port}/pause HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")), 508, "자기 포트의 /pause는 508");
    assert_eq!(send(port, &format!("POST http://127.0.0.1:{port}/set_paused HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 15\r\n\r\n{{\"paused\":true}}")), 508);
    assert_eq!(log.paused(), false, "프록시 요청 뒤에도 기록 중");
    // 긍정 전제: 위 요청들은 기록됐다(기록이 살아 있음)
    assert_eq!(log.since(0).len(), 3, "세 요청 모두 기록됨");
}
