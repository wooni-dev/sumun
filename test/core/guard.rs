// [CORE-2] 패닉 격리 (결정 Q12: 그 연결만 끊고 앱은 계속, C30: 패닉 내용이 stderr로 나가지 않음)
// 패닉 hook은 프로세스 전체 설정이다 — nextest는 테스트마다 프로세스를 따로 띄운다.
use std::io::Write;
use std::sync::{Arc, Mutex};

use sumun::core::guard::{install_panic_hook, isolate, set_report_sink, PANIC_REPORT};

#[derive(Clone)]
struct Sink(Arc<Mutex<Vec<u8>>>);

impl Write for Sink {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn panic_inside_isolate_is_caught_and_reported_with_fixed_text_only() {
    let sink = Sink(Arc::new(Mutex::new(Vec::new())));
    set_report_sink(Box::new(sink.clone()));
    install_panic_hook();
    let secret = "Cookie: sid=secret-zq7";
    let r = isolate(|| panic!("헤더 값 {secret}"));
    assert!(r.is_err());
    let text = String::from_utf8_lossy(&sink.0.lock().unwrap()).to_string();
    // 긍정 전제: 보고 한 줄이 실제로 sink에 왔다
    assert_eq!(text, PANIC_REPORT);
    assert!(!text.contains("secret-zq7"));
}

#[test]
fn isolate_runs_the_closure_and_returns_ok_without_panic() {
    let mut ran = false;
    let r = isolate(|| ran = true);
    assert!(r.is_ok());
    assert!(ran);
}

#[test]
fn panic_in_another_thread_after_hook_is_also_reported_with_fixed_text() {
    // 연결 스레드에서 isolate 밖으로 새는 패닉도 내용을 쓰지 않는다
    let sink = Sink(Arc::new(Mutex::new(Vec::new())));
    set_report_sink(Box::new(sink.clone()));
    install_panic_hook();
    let joined = std::thread::spawn(|| panic!("Authorization: Bearer leak-zq7")).join();
    assert!(joined.is_err());
    let text = String::from_utf8_lossy(&sink.0.lock().unwrap()).to_string();
    assert_eq!(text, PANIC_REPORT);
    assert!(!text.contains("leak-zq7"));
}
