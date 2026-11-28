// [NET-3] sumun-collector: 이벤트 원천 → 이름 있는 파이프(docs/ai/net3-cases.md).
// 지금은 디버그 재생 원천만 있다. 실제 ETW 원천·서비스로 실행은 NET-3b — 그 전까지 릴리스는 "실제 수집 없음"으로 끝난다.
// 웹뷰·Tauri를 쓰지 않는다(net-cases N17). 제품 코드라 print 계열 매크로를 쓰지 않는다(C30) — 결과는 종료 코드로만:
//   2 = 인자 거부·실제 수집 없음, 3 = 파이프 열기 실패(보안 설명자 등)
use sumun::core::collector::parse_args;

fn main() {
    std::process::exit(run());
}

fn run() -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Ok(a) = parse_args(&args, cfg!(debug_assertions)) else { return 2 };
    let Some(replay) = a.replay else { return 2 };
    serve_forever(&a.pipe, replay)
}

#[cfg(windows)]
fn serve_forever(pipe: &str, replay: std::path::PathBuf) -> i32 {
    use sumun::core::collector::{Hub, HubLimits, ReplaySource};
    let hub = Hub::new(Box::new(ReplaySource::new(replay)), HubLimits::default());
    match sumun::core::pipe_server::serve(pipe, hub, std::time::Duration::from_secs(1)) {
        Ok(_server) => loop {
            std::thread::sleep(std::time::Duration::from_secs(3600));
        },
        Err(_) => 3,
    }
}

#[cfg(not(windows))]
fn serve_forever(_pipe: &str, _replay: std::path::PathBuf) -> i32 {
    2
}
