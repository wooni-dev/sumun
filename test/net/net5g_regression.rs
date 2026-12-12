// [NET-5g] 회귀(구현 전에도 통과해야 정상 — O9): 원인 수정이 맞춰 보기·수집기 판정을 느슨하게 하거나 어긋나게 하지 않는다.
// 사례 docs/ai/net5g-cases.md G1(맞춰 보기를 느슨하게 만들지 않음 — D-G3 (가) 글자 그대로)·G25(수집기 key_acl은 `D:P`·`D:PAI` 둘 다 허용).
// G5·G7·G23의 가짜 SetupOs 몫은 기존 test/net/net5c_setup.rs s2·s3·s6이 본다(서비스 없음 + Parameters 남음 → SD 다시 걸기·값 지움·LastSessions 남음, 실패면 시작 0).
use sumun::core::key_acl::{judge_sddl, Kind};
use sumun::core::svc_install::{expected, matches};
use sumun::core::svc_plan::parameters_sddl;

const DIR: &str = r"C:\Program Files\sumun";
const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";

#[test]
fn r1_g1_read_back_parameters_sd_must_match_the_plan_text_exactly() {
    let want = expected(DIR).expect("기대값");
    assert_eq!(want.params_sddl, parameters_sddl());
    let mut same = want.clone();
    same.params_sddl = parameters_sddl();
    assert_eq!(matches(&want, &same), Ok(()), "긍정 전제: 계획 글자 그대로면 통과");
    let plan = parameters_sddl();
    let variants = [
        ("ACE 더함", plan.replace("(A;;KR;;;BU)", "(A;;KR;;;BU)(A;;KA;;;BU)")),
        ("주인 바뀜", plan.replacen("O:BA", "O:SY", 1)),
        ("보호 풀림", plan.replacen("D:P(", "D:(", 1)),
        ("상속 ACE", plan.replacen("(A;;KR;;;BU)", "(A;ID;KR;;;BU)", 1)),
        ("서비스 SID 권한 늘림", plan.replace(&format!("(A;;CCDCSWRPRC;;;{SVC})"), &format!("(A;;KA;;;{SVC})"))),
        ("AI 표시", plan.replacen("D:P(", "D:PAI(", 1)),
    ];
    for (what, got) in variants {
        assert_ne!(got, plan, "전제: {what} 변형이 실제로 다름");
        let mut g = want.clone();
        g.params_sddl = got.clone();
        assert_eq!(matches(&want, &g), Err("Parameters SD"), "{what}이면 맞춰 보기 실패(비교를 느슨하게 하지 않음 — D-G3 (가)): {got}");
    }
}

#[test]
fn r2_g25_collector_accepts_the_planned_parameters_sd_with_or_without_ai() {
    let plan = parameters_sddl();
    assert_eq!(judge_sddl(Kind::Parameters, &plan), Ok(()), "새 설치·고친 업데이트가 남기는 D:P 허용");
    let pai = plan.replacen("D:P(", "D:PAI(", 1);
    assert_eq!(judge_sddl(Kind::Parameters, &pai), Ok(()), "실패한 옛 업데이트가 남긴 D:PAI도 허용(L5)");
    let bad = plan.replace("(A;;KR;;;BU)", "(A;;KA;;;BU)");
    assert!(judge_sddl(Kind::Parameters, &bad).is_err(), "긍정 전제: 판정이 동작함 — 사용자 KA는 거부");
}
