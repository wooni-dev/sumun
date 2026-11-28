// [NET-3] 수집기 허브: 원천 시작·멈춤·연결 상한·밀린 몫 상한·첫 줄·심장 박동(사례 docs/ai/net3-cases.md M8·M9·M11·M12·M13, net-cases N10·N39, 결정 D5·D-M1)
// unwrap 앞에 assert를 두어 구현 전에는 단언으로 실패하게 한다(O2·R26).
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::collector::{Client, Hub, HubLimits, Publisher, Source, HEARTBEAT, HELLO};

#[derive(Default)]
struct Log {
    starts: u32,
    stops: u32,
    running: bool,
    overlap: u32,
    publishers: Vec<Publisher>,
}

// 시험 원천: 시작·멈춤을 세고, 시험이 마지막(또는 옛) Publisher로 줄을 보낸다
struct TestSource(Arc<Mutex<Log>>);

impl Source for TestSource {
    fn start(&mut self, out: Publisher) {
        let mut l = self.0.lock().unwrap();
        if l.running {
            l.overlap += 1;
        }
        l.running = true;
        l.starts += 1;
        l.publishers.push(out);
    }
    fn stop(&mut self) {
        let mut l = self.0.lock().unwrap();
        l.running = false;
        l.stops += 1;
    }
}

fn hub(limits: HubLimits) -> (Hub, Arc<Mutex<Log>>) {
    let log = Arc::new(Mutex::new(Log::default()));
    (Hub::new(Box::new(TestSource(log.clone())), limits), log)
}

fn quick() -> HubLimits {
    HubLimits { heartbeat: Duration::from_millis(200), ..HubLimits::default() }
}

fn latest(log: &Arc<Mutex<Log>>) -> Publisher {
    let p = log.lock().unwrap().publishers.last().cloned();
    assert!(p.is_some(), "원천이 시작되어 Publisher를 받음");
    p.unwrap()
}

fn att(h: &Hub) -> Client {
    let c = h.attach();
    assert!(c.is_some(), "클라이언트 붙음");
    c.unwrap()
}

fn text(b: Option<Vec<u8>>) -> Option<String> {
    b.map(|b| String::from_utf8(b).unwrap_or_else(|_| "(UTF-8 아님)".to_string()))
}

// 다음 데이터(심장 박동은 건너뜀)를 글자로. 닫히면 None
fn next_text(c: &Client) -> Option<String> {
    loop {
        let s = text(c.next())?;
        let rest: String = s.lines().filter(|l| *l != HEARTBEAT).map(|l| format!("{l}\n")).collect();
        if !rest.is_empty() {
            return Some(rest);
        }
    }
}

fn counts(log: &Arc<Mutex<Log>>) -> (u32, u32, u32) {
    let l = log.lock().unwrap();
    (l.starts, l.stops, l.overlap)
}

#[test]
fn h1_source_runs_only_while_a_client_is_attached() {
    let (h, log) = hub(quick());
    assert_eq!(counts(&log), (0, 0, 0), "클라이언트 없으면 시작 안 함");
    let c1 = att(&h);
    assert!(h.running(), "첫 클라이언트에 원천 시작");
    let c2 = att(&h);
    assert_eq!(counts(&log).0, 1, "둘째는 다시 시작 안 함");
    drop(c1);
    assert!(h.running(), "하나 남으면 계속");
    drop(c2);
    assert!(!h.running(), "마지막이 떠나면 멈춤");
    assert_eq!(counts(&log), (1, 1, 0));
}

#[test]
fn h2_first_line_is_hello_then_events_then_heartbeat_when_idle() {
    let (h, log) = hub(quick());
    let c = att(&h);
    assert_eq!(text(c.next()), Some(format!("{HELLO}\n")), "첫 데이터는 판 줄");
    assert!(latest(&log).publish("e1"));
    assert_eq!(next_text(&c), Some("e1\n".to_string()));
    let t = Instant::now();
    assert_eq!(text(c.next()), Some(format!("{HEARTBEAT}\n")), "줄이 없으면 심장 박동");
    assert!(t.elapsed() < Duration::from_secs(2), "심장 박동 간격 안: {:?}", t.elapsed());
}

#[test]
fn h3_stale_publisher_after_restart_is_ignored() {
    let (h, log) = hub(quick());
    let c = att(&h);
    let old = latest(&log);
    drop(c);
    let c2 = att(&h);
    assert_eq!(text(c2.next()), Some(format!("{HELLO}\n")));
    let new = latest(&log);
    assert!(!old.publish("stale"), "멈춘 원천의 줄은 거부");
    assert!(new.publish("fresh"), "긍정 전제: 새 원천의 줄은 받음");
    assert_eq!(next_text(&c2), Some("fresh\n".to_string()), "옛 원천 줄 없이 새 줄만");
    assert_eq!(counts(&log), (2, 1, 0));
}

#[test]
fn h4_client_cap() {
    let (h, _log) = hub(HubLimits { max_clients: 8, ..quick() });
    let cs: Vec<Client> = (0..8).map(|_| att(&h)).collect();
    assert_eq!(h.clients(), 8);
    assert!(h.attach().is_none(), "9번째는 거부");
    drop(cs);
    assert_eq!(h.clients(), 0);
    assert!(h.attach().is_some(), "자리가 나면 다시 받음");
}

#[test]
fn h5_slow_client_dropped_alone_and_gets_nothing_after() {
    let (h, log) = hub(HubLimits { max_queue: 10_000, ..quick() });
    let slow = att(&h);
    let fast = att(&h);
    assert_eq!(text(fast.next()), Some(format!("{HELLO}\n")));
    let p = latest(&log);
    let line = "x".repeat(99);
    let mut fast_got = 0usize;
    // 50줄(5KB)씩 보내고 빠른 쪽은 매번 다 읽는다 — 느린 쪽만 10KB를 넘는다
    for _ in 0..10 {
        for _ in 0..50 {
            p.publish(&line);
        }
        let t = next_text(&fast);
        assert!(t.is_some(), "빠른 클라이언트는 계속");
        fast_got += t.unwrap().lines().filter(|l| *l == line).count();
    }
    p.publish("marker");
    assert_eq!(next_text(&fast), Some("marker\n".to_string()), "빠른 클라이언트는 표식까지");
    assert_eq!(fast_got, 500, "빠른 클라이언트는 500줄 모두");
    assert!(slow.is_closed(), "밀린 몫이 상한을 넘은 클라이언트는 닫힘");
    assert_eq!(slow.next(), None, "닫힌 뒤 데이터 0(줄 중간 이어짐 없음)");
    assert!(!fast.is_closed());
}

#[test]
fn h6_late_client_gets_only_lines_after_it_attached() {
    let (h, log) = hub(quick());
    let a = att(&h);
    assert_eq!(text(a.next()), Some(format!("{HELLO}\n")));
    let p = latest(&log);
    p.publish("before");
    let b = att(&h);
    assert_eq!(text(b.next()), Some(format!("{HELLO}\n")), "늦게 붙어도 첫 줄은 판 줄");
    p.publish("after");
    assert_eq!(next_text(&b), Some("after\n".to_string()), "붙은 뒤 줄만");
    assert_eq!(next_text(&a), Some("before\nafter\n".to_string()), "먼저 붙은 쪽은 둘 다");
}

#[test]
fn h7_close_all_ends_every_client() {
    let (h, _log) = hub(quick());
    let a = att(&h);
    let b = att(&h);
    assert!(!a.is_closed(), "긍정 전제: 붙은 동안은 열림");
    h.close_all();
    assert!(a.is_closed() && b.is_closed());
    assert_eq!(a.next(), None);
    assert!(h.attach().is_none(), "닫은 뒤 새 클라이언트 거부");
}
