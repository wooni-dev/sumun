// [NET-5] 회귀(구현 전에도 통과해야 정상 — red 대상 아님, O9): 등록 계획이 기대는 기존 판정.
// 사례 docs/ai/net5-cases.md I12(서비스 키는 SCM 기본 상속 그대로 둠 — D-I11), I19(수집기 실행 파일은 등록 동사를 받지 않음 — D-I1 (다)).
use sumun::core::key_acl::{judge_sddl, Kind};
use sumun::core::service::check_args;

// net3f-cases K1: SCM이 만든 서비스 키에서 가장 흔한 모양(Services 기본 상속 그대로)
const K1: &str = "O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-1065365936-1281604716-3511738428-1654721687-432734479-3232135806-4053264122-3456934681)";

#[test]
fn r1_i12_service_key_left_as_scm_default_passes_the_collectors_check() {
    assert_eq!(judge_sddl(Kind::Service, K1), Ok(()));
    assert!(judge_sddl(Kind::Service, &K1.replace("(A;CIID;KR;;;BU)", "(A;CIID;KA;;;BU)")).is_err(), "긍정 전제: BU 쓰기면 거부");
}

#[test]
fn r2_i19_collector_refuses_setup_verbs() {
    assert!(check_args(&["sumun-collector".to_string()]).is_ok(), "긍정 전제: 서비스 이름 하나는 받음");
    for v in ["--install", "--uninstall", "/install", "install", "uninstall"] {
        assert!(check_args(&["sumun-collector".to_string(), v.to_string()]).is_err(), "{v}");
        assert!(check_args(&[v.to_string()]).is_err(), "{v} 하나만");
    }
}
