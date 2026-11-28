// [NET-3] sumun-collector: 이벤트 원천 → 이름 있는 파이프(docs/ai/net3-cases.md).
// 지금은 디버그 재생 원천만 있다. 실제 ETW 원천·서비스로 실행은 NET-3b — 그 전까지 릴리스는 "실제 수집 없음"으로 끝난다(종료 2).
// 웹뷰·Tauri를 쓰지 않는다(net-cases N17). 콘솔 창은 서비스·시험이 숨긴다.
use sumun::core::collector::parse_args;

fn main() {
    std::process::exit(run());
}

fn run() -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let a = match parse_args(&args, cfg!(debug_assertions)) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("sumun-collector: {e}");
            return 2;
        }
    };
    let Some(replay) = a.replay else {
        eprintln!("sumun-collector: 실제 수집(ETW)은 아직 없습니다");
        return 2;
    };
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
        Err(e) => {
            eprintln!("sumun-collector: {e}");
            3
        }
    }
}

#[cfg(not(windows))]
fn serve_forever(_pipe: &str, _replay: std::path::PathBuf) -> i32 {
    eprintln!("sumun-collector: Windows 전용");
    2
}
