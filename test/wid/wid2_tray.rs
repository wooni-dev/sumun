// [WID-2] 트레이 판정·글자(wid-cases WD17·WD18·WD19·WD21, 결정 WJ4 (가)·WJ5 (나)·WJ7 (가)·WJ13 (가)) — 새 동작
// 트레이 메뉴가 부르는 길(action_of → toggle_pause)과 툴팁·메뉴 글자를 Tauri 없이 확인한다.
// 표에 서로 다른 기대를 섞어 상수 stub이 어느 쪽으로도 통과하지 않게 한다. 실패 유형이 assertion이 되도록 assert_eq!를 쓴다.
use sumun::core::flow::FlowLog;
use sumun::core::retention::Budget;
use sumun::core::tray::{action_of, changed, group, pause_label, toggle_pause, tooltip, Action, Display, TICK_MS};

#[test]
fn tooltip_and_menu_text_are_fixed_words_and_exact_numbers() {
    let got = vec![
        tooltip(true, false, 0),
        tooltip(true, false, 1234),
        tooltip(true, true, 7),
        tooltip(false, false, 99),
        tooltip(true, false, 123_456_789),
    ];
    assert_eq!(
        got,
        vec![
            "sumun · 기록 중 · 0건".to_string(),
            "sumun · 기록 중 · 1,234건".to_string(),
            "sumun · 기록 멈춤 · 7건".to_string(),
            "sumun · 꺼짐".to_string(),
            "sumun · 기록 중 · 123,456,789건".to_string(),
        ]
    );
    let g: Vec<String> = [0u64, 999, 1000, 1_000_000, u64::MAX].iter().map(|n| group(*n)).collect();
    assert_eq!(g, vec!["0", "999", "1,000", "1,000,000", "18,446,744,073,709,551,615"]);
    assert_eq!((pause_label(false), pause_label(true)), ("기록 멈춤", "기록 다시 시작"));
}

#[test]
fn menu_ids_map_to_actions_and_toggle_follows_core_pause() {
    let ids: Vec<Option<Action>> = ["pause", "show", "quit", "", "PAUSE", "flow_detail"].iter().map(|i| action_of(i)).collect();
    assert_eq!(ids, vec![Some(Action::TogglePause), Some(Action::Show), Some(Action::Quit), None, None, None]);
    let log = FlowLog::new();
    let a = toggle_pause(&log);
    let b = log.paused();
    let c = toggle_pause(&log);
    let d = log.paused();
    assert_eq!((a, b, c, d), (true, true, false, false), "토글이 돌려준 값 = 코어 paused()");
}

#[test]
fn recorded_counts_everything_recorded_since_start() {
    let log = FlowLog::with_budget(Budget { max_rows: 2, max_bytes: 256 * 1024 * 1024 });
    let mut seen = vec![log.recorded()];
    for i in 0..3 {
        log.push("GET", &format!("http://127.0.0.1:1/{i}"), Some(200), None);
    }
    seen.push(log.recorded()); // 평문 3건
    log.set_paused(true);
    log.push("GET", "http://127.0.0.1:1/paused", Some(200), None);
    let id = log.start("CONNECT", "127.0.0.1:443");
    seen.push(log.recorded()); // 멈춤 중 +0
    log.set_paused(false);
    let id2 = log.start("CONNECT", "127.0.0.1:443");
    log.set_result(id2, Some(200), None);
    seen.push(log.recorded()); // CONNECT 시작·끝 = +1
    log.push("GET", "http://127.0.0.1:1/x", Some(200), None);
    seen.push(log.recorded()); // 보관 상한 2줄이어도 총수는 줄지 않음
    assert_eq!(id, 0, "멈춤 중 CONNECT는 기록 안 됨");
    assert_eq!(seen, vec![0, 3, 3, 4, 5]);
    assert_eq!(log.len(), 2, "긍정 전제: 보관 상한으로 줄은 지워짐");
}

#[test]
fn display_updates_only_when_something_changed_and_at_most_twice_a_second() {
    let a = Display { on: true, paused: false, count: 3 };
    let b = Display { on: true, paused: true, count: 3 };
    let c = Display { on: true, paused: true, count: 4 };
    let got = vec![changed(None, a), changed(Some(a), a), changed(Some(a), b), changed(Some(b), b), changed(Some(b), c)];
    assert_eq!(got, vec![Some(a), None, Some(b), None, Some(c)]);
    assert_eq!(TICK_MS >= 500, true, "갱신 간격 {TICK_MS}ms — 초당 2번 이하(WD21)");
}
