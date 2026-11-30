// [NET-3] sumun-collector: 이벤트 원천 → 이름 있는 파이프(docs/ai/net3-cases.md, net3b-cases.md).
// 원천: 디버그 재생(`--replay`)과 실제 ETW(디버그 `--etw` — 관리자 실측용, NET-3b). 서비스로 실행은 NET-3c —
// 그 전까지 릴리스는 "서비스 아님"으로 끝난다(SCM 밖 실행 거부 — B28).
// 웹뷰·Tauri를 쓰지 않는다(net-cases N17). 제품 코드라 print 계열 매크로를 쓰지 않는다(C30) — 결과는 종료 코드로만:
//   2 = 인자 거부·원천 없음, 3 = 파이프 열기 실패(보안 설명자 등)
use sumun::core::collector::{parse_args, Source};

fn main() {
    std::process::exit(run());
}

fn run() -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Ok(a) = parse_args(&args, cfg!(debug_assertions)) else { return 2 };
    let source: Box<dyn Source> = match a.replay {
        Some(replay) => Box::new(sumun::core::collector::ReplaySource::new(replay)),
        // 릴리스의 실제 원천은 서비스로만(NET-3c)
        None if a.etw && cfg!(debug_assertions) => match etw_source() {
            Some(s) => s,
            None => return 2,
        },
        None => return 2,
    };
    serve_forever(&a.pipe, source)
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
