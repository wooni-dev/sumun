// [NET-5b] 서비스 SD 판정(순수 함수) — 사례 docs/ai/net5b-cases.md S1~S11·S20·S22, net3f-cases F21. 결정 D-S1 (나)·D-S2 (가)·D-S6 (가)·D-S7 (가).
// 계획 SD(svc_plan::service_sddl — 주인 칸 없음)는 주인을 붙인 판(`O:SYG:SY` + 계획)을 긍정 전제로 쓴다(S7).
use sumun::core::key_acl::Probe;
use sumun::core::svc_acl::{judge_service, judge_service_granted, judge_service_sddl, CODE_SVC_UNSAFE, CODE_SVC_UNVERIFIED, SERVICE_READ};
use sumun::core::svc_plan::service_sddl;
use sumun::core::trace_record::{CODE_FULL, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED, CODE_UNREADABLE, CODE_UNWRITABLE};

const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const SVC_LOWER: &str = "s-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const TRUSTED_INSTALLER: &str = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
const OTHER_SVC: &str = "S-1-5-80-3055155277-3816794035-3994065555-2874236192-2635212245";
const CAP_GROUP: &str = "S-1-5-32-2158456844-3754929254-744589270-3611187126-2481208986-30837703-3416168463-2437063433";

fn plan() -> String {
    format!("O:SYG:SY{}", service_sddl())
}
fn plan_with(extra: &str) -> String {
    format!("{}{extra}", plan())
}
fn deny(sddl: &str, why: &str) {
    assert!(judge_service_sddl(sddl).is_err(), "거부여야({why}): {sddl}");
}
fn allow(sddl: &str, why: &str) {
    assert_eq!(judge_service_sddl(sddl), Ok(()), "허용이어야({why}): {sddl}");
}

#[test]
fn s1_others_get_no_change_config_dac_owner_delete_any_principal() {
    for ace in [
        "(A;;DC;;;IU)".to_string(),
        "(A;;SD;;;AU)".to_string(),
        "(A;;WD;;;SU)".to_string(),
        "(A;;WO;;;LS)".to_string(),
        format!("(A;;DC;;;{SVC})"),
        "(A;;DC;;;S-1-5-80-0)".to_string(),
        "(A;;DC;;;NS)".to_string(),
        "(A;;DC;;;BU)".to_string(),
        "(A;;DC;;;WD)".to_string(),
        format!("(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;{TRUSTED_INSTALLER})"),
        format!("(A;;DCWPRC;;;{OTHER_SVC})"),
        "(A;;DC;;;LA)".to_string(),
        "(A;;DC;;;S-1-5-21-1-2-3-1001)".to_string(),
        "(A;;DC;;;AC)".to_string(),
        "(A;;DC;;;S-1-15-3-1024-1)".to_string(),
        format!("(A;;DC;;;{CAP_GROUP})"),
        "(A;;DC;;;RC)".to_string(),
        "(A;;DC;;;WR)".to_string(),
    ] {
        deny(&plan_with(&ace), "S1 SY·BA 밖에 F21 비트");
    }
    // 긍정 전제
    allow(&plan(), "계획 SD(주인 SY)");
    allow(&format!("O:SYG:SYD:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;{SVC})"), "OS 정규형");
    allow(&format!("O:BA{}", service_sddl()), "주인 BA");
    allow(&plan_with("(A;;CCLCSWLORC;;;AU)"), "남에게 읽기 계열");
    allow(&plan_with("(A;;LC;;;S-1-15-3-1024-1)"), "능력 SID에 상태 조회");
}

#[test]
fn s2_service_rights_table_not_key_table() {
    for r in ["KW", "KA", "FW", "FA", "0x20006", "0x120116", "0xF003F"] {
        deny(&plan_with(&format!("(A;;{r};;;IU)")), "S2 DC 포함 별칭·16진");
    }
    // D-S1 (나): KR·KX(CC·SW·RP·RC — 시작 포함)·FX(WP 포함) 거부, D-S6 (가): FR(SYNCHRONIZE) 거부
    for r in ["KR", "KX", "FX", "FR"] {
        deny(&plan_with(&format!("(A;;{r};;;IU)")), "S2 D-S1 (나)·D-S6 (가)");
    }
    for r in ["0x20006", "KW", "DCLCRC", "0xF01FF", "CCDCLCSWRPWPDTLOCRSDRCWDWO", "0x2", "0X2", "DC"] {
        deny(&plan_with(&format!("(A;;{r};;;IU)")), "S2 같은 SD의 다른 표기");
    }
    // 긍정 전제: 키 표로 보면 LC가 하위 키 만들기라 거부되는 판
    allow(&plan_with("(A;;LCRC;;;IU)"), "IU LCRC");
    allow(&format!("O:SYG:SYD:(A;;LCRC;;;{SVC})"), "svc LCRC");
}

#[test]
fn s3_generic_rights_use_service_mapping() {
    for r in ["GA", "GW", "0x40000000", "0x10000000", "GX", "0x20000000"] {
        deny(&plan_with(&format!("(A;;{r};;;IU)")), "S3 서비스 GW=DC·RC, GX=RP·WP·DT·CR");
    }
    deny(&plan_with(&format!("(A;;GW;;;{SVC})")), "S3 svc GW");
    deny(&plan_with("(A;CIIO;GA;;;IU)"), "S3 상속 전용 G* — D-S6 (가)");
    // 긍정 전제: 서비스 GR은 읽기 계열(CC·LC·SW·LO·RC)뿐
    allow(&plan_with("(A;;GR;;;IU)"), "GR");
    allow(&plan_with("(A;;0x80000000;;;IU)"), "GENERIC_READ 16진");
}

#[test]
fn s4_sid_and_rights_notation_normalized() {
    for sid in ["S-1-5-4", "s-1-5-4", "S-1-5-0x4", "iu", "S-1-5-04"] {
        deny(&plan_with(&format!("(A;;DC;;;{sid})")), "S4 IU 다른 표기");
    }
    deny(&plan_with("(A;;WD;;;IU)"), "S4 권한 자리 WD = WRITE_DAC");
    deny(&plan_with("(A;;DC;;;RC)"), "S4 SID 자리 RC = RESTRICTED");
    deny(&plan_with("(A;;0x00000002;;;IU)"), "S4 앞 0 16진");
    allow(&plan_with("(A;;RC;;;WD)"), "Everyone에 SD 읽기만");
    allow(&format!("O:SYG:SYD:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;{SVC_LOWER})"), "소문자 svc");
}

#[test]
fn s5_conditional_object_callback_aces_count_as_grants() {
    for ace in [
        "(XA;;DC;;;IU;(!(WIN://ISMULTISESSIONSKU)))",
        "(XA;;GA;;;WD;(Exists WIN://SYSAPPID))",
        "(OA;;DC;00000000-0000-0000-0000-000000000001;;IU)",
        "(ZA;;DC;;;IU;(Exists x))",
    ] {
        deny(&plan_with(ace), "S5 조건·형식과 상관없이 F21 비트");
    }
    for bad in ["(AU;SA;DC;;;IU)", "(ML;;NW;;;HI)", "(Q;;DC;;;IU)", "(A;;DC;;IU)", "(A;;LC;;;IU", "A;;LC;;;IU)"] {
        deny(&plan_with(bad), "S5 해석 못 하는 ACE·망가진 ACL");
    }
    allow(&plan_with("(XA;;LC;;;IU;(!(WIN://ISMULTISESSIONSKU)))"), "조건 읽기 ACE");
}

#[test]
fn s6_deny_aces_do_not_count_as_protection() {
    deny(&plan_with("(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;IU)(D;;DC;;;IU)"), "S6 허용 뒤 거부");
    deny(&plan_with("(D;;DC;;;IU)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;IU)"), "S6 거부 먼저(WD·WO·SD 남음)");
    deny(&plan_with("(D;;GA;;;S-1-5-80-0)(A;;DC;;;LS)"), "S6 다른 그룹 겨눈 거부");
    allow(&plan_with("(D;;GA;;;AN)"), "무관한 거부 ACE");
}

#[test]
fn s7_owner_must_be_system_or_admins() {
    let dacl = service_sddl();
    for o in [SVC, "LS", "S-1-5-19", "IU", "S-1-5-21-1-2-3-1001", TRUSTED_INSTALLER] {
        deny(&format!("O:{o}{dacl}"), "S7 주인");
    }
    deny(&format!("O:LS{dacl}(A;;RC;;;OW)"), "S7 OW로 주인 권한을 줄여도 주인 LS");
    deny(&dacl, "S7 주인 칸 없음 — D-S2 (가)");
    allow(&plan(), "주인 SY");
    allow(&format!("O:BA{dacl}"), "주인 BA");
    allow(&format!("O:BA{dacl}(A;;GA;;;OW)"), "주인 BA + OW 전체");
    allow(&format!("O:SYG:LS{dacl}"), "그룹 칸은 판정에 영향 없음");
}

#[test]
fn s8_null_or_missing_dacl_rejected_empty_dacl_distinct() {
    for s in ["O:SYG:SYD:NO_ACCESS_CONTROL", "O:SY", "O:SYD:AINO_ACCESS_CONTROL", "O:SYG:SY"] {
        deny(s, "S8 NULL DACL·DACL 없음");
    }
    allow("O:SYD:", "빈 DACL은 NULL과 다름(남에게 아무것도 없음)");
}

#[test]
fn s9_inherit_flags_still_grant_unless_strictly_judged() {
    deny(&plan_with("(A;CI;DC;;;IU)"), "S9 IO 없는 CI");
    deny(&plan_with("(A;OICI;WD;;;SU)"), "S9 OICI");
    deny(&plan_with("(A;CIIO;DC;;;IU)"), "S9 상속 전용 — D-S6 (가)");
    allow(&plan_with("(A;OICI;CCLCSWLOCRRC;;;SY)"), "SY에 CI");
    allow(&plan_with("(A;CI;LC;;;IU)"), "CI 읽기");
}

#[test]
fn s10_rights_merge_per_principal_and_unknown_bits_are_dangerous() {
    deny(&plan_with("(A;;LC;;;IU)(A;;DC;;;IU)"), "S10 같은 주체 둘째 ACE");
    deny(&format!("O:SYG:SYD:(A;;LCRC;;;{SVC})(A;;0x2;;;{SVC_LOWER})"), "S10 svc 표기 다른 둘째 ACE");
    for r in ["0x200", "0x100000", "0x1000000", "0x2000000"] {
        deny(&plan_with(&format!("(A;;{r};;;IU)")), "S10 모르는 비트 — D-S6 (가)");
    }
    allow(&plan_with("(A;;LC;;;IU)(A;;RC;;;IU)"), "합쳐도 읽기 계열");
}

#[test]
fn s11_label_does_not_change_verdict() {
    allow(&format!("{}S:(ML;;NW;;;HI)", plan()), "레이블 있어도 허용");
    deny(&format!("{}(A;;DC;;;IU)S:(ML;;NW;;;SI)", plan()), "레이블 있어도 거부");
}

#[test]
fn s22_real_windows_shapes_against_plan() {
    // ⓐ 흔한 꼴 148개(IU·SU에 CR) ⓑ DoSvc 꼴 ⓒ AppXSvc 꼴(주인·ACE TrustedInstaller) ⓓ lfsvc 꼴(조건 RP·WP) ⓔ 4개 꼴(BU RP)
    deny("O:SYG:SYD:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)", "S22ⓐ CR — D-S1 (나)");
    deny(&format!("O:SYG:SYD:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;DCWPRC;;;{OTHER_SVC})"), "S22ⓑ");
    deny(&format!("O:{TRUSTED_INSTALLER}G:{TRUSTED_INSTALLER}D:(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;{TRUSTED_INSTALLER})(A;;CCLCSWRPWPDTLOCRRC;;;SY)"), "S22ⓒ");
    deny("O:SYG:SYD:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(XA;;LCRPWP;;;IU;(!(WIN://ISMULTISESSIONSKU)))", "S22ⓓ — D-S1 (나)");
    deny("O:SYG:SYD:(A;;CCLCLORC;;;AU)(A;;CCDCLCSWRPWPDTLORCWDWO;;;SY)(A;;CCLCSWRPWPDTLORCWDWO;;;BA)(A;;CCLCRPLO;;;BU)", "S22ⓔ BU RP — D-S1 (나)");
    allow(&plan(), "계획 SD");
    allow(&format!("O:BAG:SY{}", service_sddl()), "계획 SD 주인 BA");
}

#[test]
fn s13_s20_granted_and_codes() {
    assert_eq!(SERVICE_READ, 0x2008D, "읽기 계열 CC·LC·SW·LO·RC");
    assert!(judge_service_granted(0x2 | 0x20004).is_err(), "받은 권한에 DC");
    for bit in [0x2u32, 0x10, 0x20, 0x40, 0x100, 0x1_0000, 0x4_0000, 0x8_0000, 0x200, 0x10_0000] {
        assert!(judge_service_granted(0x20004 | bit).is_err(), "받은 권한에 {bit:#x}");
    }
    assert_eq!(judge_service_granted(0x20004), Ok(()), "긍정 전제: LC·RC만");
    assert_eq!(judge_service_granted(SERVICE_READ), Ok(()), "긍정 전제: 읽기 계열 전부");

    assert_eq!(judge_service(&Probe::Missing), Err(CODE_SVC_UNVERIFIED), "서비스 없음(1060)");
    for e in [5u32, 6, 122, 123, 1072, 1115, 1346] {
        assert_eq!(judge_service(&Probe::Unreadable(e)), Err(CODE_SVC_UNVERIFIED), "못 읽음 {e}");
    }
    assert_eq!(judge_service(&Probe::Seen { sddl: plan_with("(A;;DC;;;IU)"), granted: 0x20004 }), Err(CODE_SVC_UNSAFE), "해석 틀림 + 자기 시험 깨끗");
    assert_eq!(judge_service(&Probe::Seen { sddl: plan(), granted: 0x20024 }), Err(CODE_SVC_UNSAFE), "해석 허용 + 자기 시험 WP");
    assert_eq!(judge_service(&Probe::Seen { sddl: plan(), granted: 0x20004 }), Ok(()), "긍정 전제: 둘 다 허용");

    let others = [CODE_UNREADABLE, CODE_UNWRITABLE, CODE_FULL, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED];
    for c in [CODE_SVC_UNSAFE, CODE_SVC_UNVERIFIED] {
        assert!(!others.contains(&c), "S20 키 번호와 다름: {c:#x}");
        assert_eq!(c & 0x2000_0000, 0x2000_0000, "고객 비트");
    }
    assert_ne!(CODE_SVC_UNSAFE, CODE_SVC_UNVERIFIED, "S20 틀림·확인 못 함 구별");
}
