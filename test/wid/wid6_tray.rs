// [WID-6] 트레이 툴팁에 포트(WID 보고서 결정 15) — 새 동작. 포트는 숫자뿐이라 기록 글자가 들어가지 않는다(WD19 규칙 안).
// 표에 서로 다른 기대를 섞어 상수 stub이 통과하지 않게 한다. 실패 유형이 assertion이 되도록 assert_eq!를 쓴다.
use sumun::core::tray::{tooltip, tooltip_at};

#[test]
fn tooltip_shows_the_port_with_fixed_words_and_exact_numbers() {
    let got = vec![
        tooltip_at(Some(8080), true, false, 0),
        tooltip_at(Some(9090), true, false, 1234),
        tooltip_at(Some(1), true, true, 7),
        tooltip_at(Some(65535), false, false, 99),
    ];
    assert_eq!(
        got,
        vec![
            "sumun :8080 · 기록 중 · 0건".to_string(),
            "sumun :9090 · 기록 중 · 1,234건".to_string(),
            "sumun :1 · 기록 멈춤 · 7건".to_string(),
            "sumun :65535 · 꺼짐".to_string(),
        ]
    );
}

#[test]
fn tooltip_without_a_port_is_the_old_text() {
    // 포트를 알 수 없으면(잘못된 인자) 예전 글자 그대로 — 긍정 전제: 포트가 있으면 다름
    assert_eq!(tooltip_at(None, true, false, 3), tooltip(true, false, 3));
    assert_eq!(tooltip_at(None, false, false, 0), "sumun · 꺼짐");
    assert_ne!(tooltip_at(Some(8080), true, false, 3), tooltip(true, false, 3), "포트가 있으면 글자가 다름");
}
