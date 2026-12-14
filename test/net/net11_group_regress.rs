// [NET-11] 회귀(구현 전에도 통과해야 정상 — O9): 기대 그룹은 빈 글자, 남은 그룹은 맞춰 보기가 실패로 잡음.
// 사례 docs/ai/net11-cases.md G5·G7·G9. "없다"를 보는 단언 앞에 긍정 전제(O30).
use sumun::core::svc_install::{expected, matches};

const DIR: &str = r"C:\Program Files\sumun";

#[test]
fn r1_expected_group_is_empty() {
    // G5: 이름 있는 그룹을 쓰지 않음
    let want = expected(DIR).expect("기대값");
    assert_eq!(want.group, "", "기대 그룹은 빈 글자");
}

#[test]
fn r2_leftover_group_fails_closed() {
    // G7·G9: 경쟁 등으로 그룹이 남으면 "그룹"으로 실패
    let want = expected(DIR).expect("기대값");
    assert_eq!(matches(&want, &want.clone()), Ok(()), "긍정 전제: 같으면 통과");
    let mut got = want.clone();
    got.group = "X".to_string();
    assert_eq!(matches(&want, &got), Err("그룹"), "남은 그룹 X는 실패");
}
