//! [WID-2] 트레이의 글자와 메뉴 동작(wid-cases WD17·WD18·WD19·WD21, 결정 WJ4 (가)·WJ5 (나)·WJ7 (가)·WJ13 (가)).
//! Tauri 없이 판정만 한다 — 앱(src/app.rs)은 메뉴 id를 `action_of`로 바꾸고, 툴팁·메뉴 글자는 이 파일의 함수로만 만든다.
//! - 툴팁·메뉴에는 기록 글자(호스트·URL)를 넣지 않는다: 숨은 문자 표시를 할 수 없고 128칸에서 잘린다(WD19).
//! - 건수 = 앱을 켠 뒤 기록한 총수(`FlowLog::recorded`). 멈춤 중에는 늘지 않고, 보관 상한으로 지워도 줄지 않는다(WJ5 (나)).
//! - 갱신은 `TICK_MS`마다 바뀐 때만(WD21 — 기록마다 갱신하지 않음).
//! - [WID-6] 앱은 포트를 붙인 `tooltip_at`을 쓴다(결정 15). `tooltip`은 포트 없는 글자로 그대로 둔다.
use crate::core::flow::FlowLog;

/// 트레이 표시를 다시 볼 간격. 초당 2번 이하
pub const TICK_MS: u64 = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    TogglePause,
    Show,
    Quit,
    /// [WID-3] 위젯 보이기/숨기기(WN2 — 작업 표시줄 단추가 없는 위젯을 되돌리는 길)
    ToggleWidget,
}

/// 트레이에 보이는 상태
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Display {
    pub on: bool,
    pub paused: bool,
    pub count: u64,
}

/// "sumun · 기록 중 · 1,234건" / "sumun · 기록 멈춤 · N건" / "sumun · 꺼짐"
pub fn tooltip(on: bool, paused: bool, count: u64) -> String {
    if !on {
        return "sumun · 꺼짐".to_string();
    }
    let state = if paused { "기록 멈춤" } else { "기록 중" };
    format!("sumun · {state} · {}건", group(count))
}

/// [WID-6] 포트를 붙인 툴팁(WID 보고서 결정 15): "sumun :8080 · 기록 중 · N건" / "sumun :8080 · 꺼짐".
/// 포트는 숫자뿐이라 기록 글자가 들어가지 않는다(WD19). 포트를 모르면(None) `tooltip`과 같다.
pub fn tooltip_at(port: Option<u16>, on: bool, paused: bool, count: u64) -> String {
    let base = tooltip(on, paused, count);
    match port {
        Some(p) => base.replacen("sumun", &format!("sumun :{p}"), 1),
        None => base,
    }
}

/// 세 자리마다 쉼표(축약하지 않는다 — WE11)
pub fn group(n: u64) -> String {
    let d = n.to_string();
    let mut out = String::with_capacity(d.len() + d.len() / 3);
    for (i, c) in d.chars().enumerate() {
        if i > 0 && (d.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// 멈춤 메뉴 글자: 기록 중이면 "기록 멈춤", 멈춰 있으면 "기록 다시 시작"(WJ7 (가) — 포트는 닫지 않는다)
pub fn pause_label(paused: bool) -> &'static str {
    if paused { "기록 다시 시작" } else { "기록 멈춤" }
}

/// 메뉴 id → 동작. 모르는 id는 아무것도 하지 않는다
pub fn action_of(id: &str) -> Option<Action> {
    match id {
        "pause" => Some(Action::TogglePause),
        "show" => Some(Action::Show),
        "quit" => Some(Action::Quit),
        "widget" => Some(Action::ToggleWidget),
        _ => None,
    }
}

/// 기록 멈춤을 뒤집고 바뀐 뒤의 값을 돌려준다(창의 set_paused 명령과 같은 코어 상태)
pub fn toggle_pause(log: &FlowLog) -> bool {
    let now = !log.paused();
    log.set_paused(now);
    log.paused()
}

/// 앞의 표시와 다를 때만 새 표시
pub fn changed(prev: Option<Display>, now: Display) -> Option<Display> {
    if prev == Some(now) { None } else { Some(now) }
}
