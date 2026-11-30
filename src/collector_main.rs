// [NET-3] sumun-collector: 이벤트 원천 → 이름 있는 파이프(docs/ai/net3-cases.md, net3b-cases.md, net3c-cases.md).
// 릴리스: 인자 0개만, Windows 서비스로만(SCM 디스패처 — NET-3c). SCM 밖에서 실행하면 종료 코드 4(C1·B28).
// 디버그: 재생(`--replay`), 실제 ETW(`--etw` — 관리자 실측용, NET-3b), 패닉 시험 원천(`--panic-test` — C21).
// 어느 스레드에서든 패닉하면 프로세스를 끝낸다 — 반쯤 살아 있는 수집기가 세션을 쥔 채 RUNNING으로 남지 않게(D-C8).
// 웹뷰·Tauri를 쓰지 않는다(net-cases N17). 제품 코드라 print 계열 매크로를 쓰지 않는다(C30) — 결과는 종료 코드로만:
//   2 = 인자 거부·원천 없음, 3 = 파이프 열기 실패(보안 설명자 등), 4 = SCM 밖 실행, 5 = 디스패처 실패
use sumun::core::collector::{parse_args, Source};

fn main() {
    std::panic::set_hook(Box::new(|_| std::process::abort()));
    std::process::exit(run());
}

fn run() -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Ok(a) = parse_args(&args, cfg!(debug_assertions)) else { return 2 };
    if !cfg!(debug_assertions) {
        return service();
    }
    let source: Box<dyn Source> = match a.replay {
        Some(replay) => Box::new(sumun::core::collector::ReplaySource::new(replay)),
        None if a.etw => match etw_source() {
            Some(s) => s,
            None => return 2,
        },
        None if a.panic_test => match panic_source() {
            Some(s) => s,
            None => return 2,
        },
        None => return 2,
    };
    serve_forever(&a.pipe, source)
}

#[cfg(windows)]
fn service() -> i32 {
    sumun::core::svc_win::run_dispatcher()
}

#[cfg(not(windows))]
fn service() -> i32 {
    2
}

#[cfg(debug_assertions)]
fn panic_source() -> Option<Box<dyn Source>> {
    Some(Box::new(sumun::core::collector::PanicSource))
}

#[cfg(not(debug_assertions))]
fn panic_source() -> Option<Box<dyn Source>> {
    None
}

#[cfg(windows)]
fn etw_source() -> Option<Box<dyn Source>> {
    Some(Box::new(sumun::core::etw::EtwSource::new()))
}

#[cfg(not(windows))]
fn etw_source() -> Option<Box<dyn Source>> {
    None
}

#[cfg(windows)]
fn serve_forever(pipe: &str, source: Box<dyn Source>) -> i32 {
    use sumun::core::collector::{Hub, HubLimits};
    let hub = Hub::new(source, HubLimits::default());
    match sumun::core::pipe_server::serve(pipe, hub, std::time::Duration::from_secs(1)) {
        Ok(_server) => loop {
            std::thread::sleep(std::time::Duration::from_secs(3600));
        },
        Err(_) => 3,
    }
}

#[cfg(not(windows))]
fn serve_forever(_pipe: &str, _source: Box<dyn Source>) -> i32 {
    2
}
