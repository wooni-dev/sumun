// [NET-4d] 회귀(제품 코드는 NET-4·NET-4b에 있음 — 구현 전에도 통과해야 정상, red 대상 아님 O9).
// 사례 docs/ai/net4b-cases.md B17(느린 OS 질문 동안 상태 명령)·B27(릴리스 판정은 같은 파일만으로 받지 않음)·B28(기대 파일 없음 → 확인 실패, D-B8 (가)).
// 기대 바꾼 것(progress.md [NET-4d] 계획 — O93): B17의 실제 앱 종료 시간은 앱이 실행 스레드를 기다리지 않는다는 정적 검사(net4d-proc p5)로 대신.
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use sumun::core::net_client::{judge, Facts, NetState, Service, Target};
use sumun::core::net_client_win::{spawn, Os, PipeHandle};
use sumun::core::net_link::{NetLink, START_TEXT};

const LS: &str = "S-1-5-19";
const USER: &str = "S-1-5-21-147334141-197386977-3061153695-1001";

// 서비스 관리자 질문이 10초 걸리는 가짜(부팅 직후 느린 서비스 관리자 — L13). 시험 끝에 `fast`로 풀어 준다
struct SlowOs {
    entered: Arc<AtomicUsize>,
    fast: Arc<AtomicBool>,
}
impl SlowOs {
    fn nap(&self) {
        self.entered.fetch_add(1, Ordering::SeqCst);
        let end = Instant::now() + Duration::from_secs(10);
        while Instant::now() < end && !self.fast.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(20));
        }
    }
}
impl Os for SlowOs {
    fn service(&mut self) -> Service {
        self.nap();
        Service::NotInstalled
    }
    fn facts(&mut self, _pipe: &PipeHandle, _e: &Path) -> Facts {
        self.nap();
        Facts { service: Service::NotInstalled, server_pid: Err(1), owner: Err(1), same_file: Err(1) }
    }
}

#[test]
fn b17_status_answers_quickly_while_os_question_is_slow() {
    let link = NetLink::new(|| false);
    let entered = Arc::new(AtomicUsize::new(0));
    let fast = Arc::new(AtomicBool::new(false));
    let os = SlowOs { entered: entered.clone(), fast: fast.clone() };
    // 없는 시험 이름 → 열기 2 → closed_state가 서비스 상태를 묻는다(느림)
    let pipe = format!(r"\\.\pipe\sumun-net4d-none-{}", std::process::id());
    let h = spawn(Target::Debug(pipe), "C:\\none\\sumun-collector.exe".into(), Box::new(os), Box::new(link.clone()));
    let t0 = Instant::now();
    while entered.load(Ordering::SeqCst) == 0 && t0.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(entered.load(Ordering::SeqCst), 1, "긍정 전제: 실행 스레드가 느린 OS 질문에 들어감");
    // 느린 질문 동안(약 9초) 0.1초마다 상태 — 각 응답 ≤ 1초, 시작 문구
    let mut worst = Duration::ZERO;
    let mut calls = 0;
    while t0.elapsed() < Duration::from_secs(9) {
        let s0 = Instant::now();
        let s = link.status();
        worst = worst.max(s0.elapsed());
        calls += 1;
        assert!(s.starts_with(START_TEXT), "느린 질문 동안 시작 문구: {s}");
        thread::sleep(Duration::from_millis(100));
    }
    assert!(calls >= 50, "상태를 충분히 부름: {calls}");
    assert!(worst <= Duration::from_secs(1), "상태 응답 ≤ 1초: {worst:?}");
    // 긍정 전제: 질문이 끝나면 상태가 실제로 바뀜
    let t1 = Instant::now();
    while link.state().is_none() && t1.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(link.state(), Some(NetState::NoCollector), "느린 질문 뒤 수집기 없음");
    fast.store(true, Ordering::SeqCst);
    h.stop();
}

fn real_facts(pid: u32) -> Facts {
    Facts { service: Service::Running(pid), server_pid: Ok(pid), owner: Ok(LS.to_string()), same_file: Ok(true) }
}

#[test]
fn b27_release_judge_never_accepts_on_same_file_alone() {
    let r = Target::Release;
    assert!(judge(&r, &real_facts(1234)), "긍정 전제: 진짜와 같은 사실은 받음");
    // 기대 파일이 가짜를 가리켜 same_file이 참이 되어도(폴더 이름 바꾸기·정션 — L3), 서비스 PID·주인이 틀리면 받지 않는다
    let fake_pid = 777;
    let cases: Vec<(&str, Facts)> = vec![
        ("서비스 없음", Facts { service: Service::NotInstalled, server_pid: Ok(fake_pid), owner: Ok(USER.into()), same_file: Ok(true) }),
        ("서비스는 돌지만 PID 다름", Facts { service: Service::Running(1234), server_pid: Ok(fake_pid), owner: Ok(USER.into()), same_file: Ok(true) }),
        ("PID 같음·주인 사용자", Facts { service: Service::Running(fake_pid), server_pid: Ok(fake_pid), owner: Ok(USER.into()), same_file: Ok(true) }),
        ("PID 다름·주인 LS", Facts { service: Service::Running(1234), server_pid: Ok(fake_pid), owner: Ok(LS.into()), same_file: Ok(true) }),
    ];
    for (tag, f) in cases {
        assert!(!judge(&r, &f), "릴리스는 같은 파일만으로 받지 않음: {tag}");
    }
}

#[test]
fn b28_release_copy_without_expected_file_is_verify_failed() {
    // 서비스 RUNNING·PID 같음·주인 LS인데 앱 옆에 기대 파일이 없음(복사본 실행 — 2) → 거부, 문구는 "수집기 확인 실패"(D-B8 (가))
    let f = Facts { same_file: Err(2), ..real_facts(1234) };
    assert!(!judge(&Target::Release, &f), "기대 파일 없음 → 거부");
    assert!(!judge(&Target::Release, &Facts { same_file: Ok(false), ..real_facts(1234) }), "다른 파일 → 거부");
    assert_eq!(NetState::VerifyFailed.text(), "수집기 확인 실패", "D-B8 (가) 문구");
}
