//! [CORE-2] 패닉 격리(결정 Q12)와 패닉 보고(C30).
//! - `isolate`: 연결 하나의 일을 감싸 패닉이 나도 그 연결만 끝나게 한다(앱은 계속).
//! - `install_panic_hook`: 패닉 메시지(헤더 값이 들어 있을 수 있음)를 쓰지 않고 고정 문구 한 줄만 쓴다.
//! - `set_report_sink`: 그 한 줄을 쓸 곳(기본 stderr). 테스트가 내용을 확인할 수 있게 한다.
use std::io::Write;
use std::panic::{self, AssertUnwindSafe};
use std::sync::Mutex;

pub const PANIC_REPORT: &str = "sumun: 내부 오류로 연결 하나를 닫았습니다\n";

static SINK: Mutex<Option<Box<dyn Write + Send>>> = Mutex::new(None);

/// f를 실행한다. f가 패닉하면 Err.
pub fn isolate<F: FnOnce()>(f: F) -> Result<(), ()> {
    panic::catch_unwind(AssertUnwindSafe(f)).map_err(|_| ())
}

/// 패닉 내용 대신 PANIC_REPORT만 쓰는 hook을 건다(프로세스 전체).
pub fn install_panic_hook() {
    panic::set_hook(Box::new(|_| report()));
}

pub fn set_report_sink(w: Box<dyn Write + Send>) {
    *SINK.lock().unwrap_or_else(|e| e.into_inner()) = Some(w);
}

fn report() {
    let mut g = SINK.lock().unwrap_or_else(|e| e.into_inner());
    match g.as_mut() {
        Some(w) => {
            let _ = w.write_all(PANIC_REPORT.as_bytes());
            let _ = w.flush();
        }
        None => {
            let _ = std::io::stderr().write_all(PANIC_REPORT.as_bytes());
        }
    }
}
