//! [WID-2b] 한 번만 실행의 판정(wid2b-cases WP3·WP4·WP13·WP15, 결정 WR1·WR2 (가)). OS를 부르지 않는다 — 부르는 쪽은 src/app_single.rs.
//! - 범위는 포트마다(WR2): 다른 포트의 sumun은 따로 돈다(병렬 시험·두 포트를 일부러 쓰는 경우).
//! - "첫 번째가 있다"는 이름이 아니라 **포트 주인**으로 판정한다(WR1): 이름은 누구나 먼저 잡을 수 있어(WP3·WP4) 이름으로 판정하면
//!   시작 거부·가짜 첫 번째가 생긴다. 127.0.0.1:P·[::1]:P 둘 다 같은 PID가 쥐고, 그 PID의 실행 파일이 자기와 같을 때만 첫 번째.
//! - 신호는 내용 없는 이름 있는 이벤트(세션 이름 공간 `Local\` — 다른 세션·다른 사용자 이름 공간이 아님, WP13).

/// 포트 P의 "main을 보여라" 신호 이벤트 이름
pub fn signal_name(port: u16) -> String {
    format!(r"Local\sumun-show-{port}")
}

/// 두 주소의 주인 PID와 "그 PID가 sumun인가" 판정 → 첫 번째 sumun의 PID(아니면 None — 남이 하나라도 쥐었거나 주인을 모름)
pub fn first_pid(v4: Option<u32>, v6: Option<u32>, is_sumun: impl Fn(u32) -> bool) -> Option<u32> {
    match (v4, v6) {
        (Some(a), Some(b)) if a == b && is_sumun(a) => Some(a),
        _ => None,
    }
}

/// 실행 파일 경로가 같은가: `\\?\` 앞머리를 빼고, `/`와 `\`를 같게, 대소문자 무시(Windows 경로). 빈 경로는 늘 다름
pub fn same_exe(a: &str, b: &str) -> bool {
    fn norm(p: &str) -> String {
        let p = p.strip_prefix(r"\\?\").unwrap_or(p);
        p.replace('/', "\\").to_lowercase()
    }
    !a.is_empty() && !b.is_empty() && norm(a) == norm(b)
}
