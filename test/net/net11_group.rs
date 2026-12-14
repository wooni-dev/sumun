// [NET-11] 업데이트(다시 설정) 뒤에도 새 설치와 같은 서비스 등록 값 — 빈 Group 값을 만들지 않음.
// 사례 docs/ai/net11-cases.md G1·G5·G8, 결정 D-G1 (다)·D-G2 (가). 실제 키 값 비교(G2·G3)는 관리자 실측(NET-5k).
use sumun::core::svc_install::reconfigure_group;

#[test]
fn n1_reconfigure_group_keeps_empty_and_resets_named() {
    // D-G1 (다): 지금 그룹이 비었으면 null(안 바꿈 — 새 설치처럼 값을 만들지 않음)
    assert_eq!(reconfigure_group(Some("")), None, "빈 그룹이면 그룹 칸을 바꾸지 않음(null)");
    // G1: 비지 않았거나 못 읽었으면 "그룹 없음"으로 되돌림
    for g in ["X", " ", "SpoolerGroup"] {
        assert_eq!(reconfigure_group(Some(g)), Some(""), "그룹 {g:?}은 빈 글자로 되돌림");
    }
    assert_eq!(reconfigure_group(None), Some(""), "못 읽으면 되돌림(지금처럼)");
}

#[test]
fn n2_reconfigure_source_uses_choice_and_keeps_other_fields() {
    // G5·G8·D-G2: 다시 설정은 그룹 칸만 고르고, 계정·표시 이름·의존·이미지 경로 칸은 그대로
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/core/svc_setup_win.rs");
    let src = std::fs::read_to_string(path).expect("svc_setup_win.rs 읽기");
    let start = src.find("fn reconfigure(").expect("fn reconfigure 있음");
    let rest = &src[start..];
    let end = rest[1..].find("\n    fn ").map(|i| i + 1).unwrap_or(rest.len());
    let body = &rest[..end];
    assert!(body.contains("ChangeServiceConfigW("), "긍정 전제: 본문을 찾음:\n{body}");
    for need in ["wide(ACCOUNT)", "wide(DISPLAY_NAME)", "no_deps.as_ptr()", "wide(image_path)"] {
        assert!(body.contains(need), "다른 칸 그대로 — {need} 있음:\n{body}");
    }
    assert!(body.contains("reconfigure_group("), "그룹 칸은 reconfigure_group으로 고름:\n{body}");
}
