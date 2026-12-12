// [NET-5b] 실제 SCM 읽기 길(일반 권한, 읽기만 — 바꾸는 호출 0) — 사례 docs/ai/net5b-cases.md S12·S13·S16, 결정 D-S9 (나).
// 이미 있는 Windows 서비스를 읽기만 한다. 실제 sumun-collector는 설치 전이라 없음(1060). 실제 자기 시험 결과에 기대는 거부 단언은
// "일반 사용자에게 WP가 열리는 서비스가 있다"는 이 PC 관찰(K6)을 긍정 전제로 쓰는 것 하나뿐(S21).
use std::process::Command;
use sumun::core::key_acl::Probe;
use sumun::core::service::SERVICE_NAME;
use sumun::core::svc_acl::{judge_service, probe_with, CODE_SVC_UNSAFE, ERROR_IMPERSONATING};
use sumun::core::svc_query_win::WinScm;
use windows_sys::Win32::Security::{ImpersonateSelf, RevertToSelf, SecurityImpersonation};

const READ_CONTROL: u32 = 0x2_0000;
const DANGEROUS_FOR_USER: u32 = 0x2 | 0x1_0000 | 0x4_0000 | 0x8_0000;

#[test]
fn w1_existing_service_is_seen_with_owner_and_dacl_missing_service_is_missing() {
    let p = probe_with(&mut WinScm, "EventLog");
    let Probe::Seen { sddl, granted } = p else { panic!("EventLog는 읽혀야 함: {p:?}") };
    assert!(sddl.starts_with("O:SY") || sddl.starts_with("O:BA"), "주인 칸이 있고 SY·BA(K1): {sddl}");
    assert!(sddl.contains("D:"), "DACL 칸: {sddl}");
    assert!(!sddl.contains("S:"), "SACL·레이블은 묻지 않음(S11): {sddl}");
    assert_ne!(granted & READ_CONTROL, 0, "자기 시험이 RC를 잡음: {granted:#x}");
    assert_eq!(granted & DANGEROUS_FOR_USER, 0, "일반 사용자에게 DC·SD·WD·WO는 열리지 않음(K6): {granted:#x}");

    assert_eq!(probe_with(&mut WinScm, SERVICE_NAME), Probe::Missing, "설치 전 sumun-collector 없음(1060)");
    assert_eq!(probe_with(&mut WinScm, "sumun-net5b-none-7f3a"), Probe::Missing);
}

fn service_names() -> Vec<String> {
    let out = Command::new(r"C:\Windows\System32\sc.exe").args(["query", "type=", "service", "state=", "all"]).output().expect("sc.exe");
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| l.trim().strip_prefix("SERVICE_NAME:").map(|n| n.trim().to_string()))
        .collect()
}

#[test]
fn w2_self_test_catches_stop_right_on_a_real_service() {
    let names = service_names();
    assert!(names.len() > 50, "긍정 전제: 서비스 목록을 읽음({})", names.len());
    let mut wp = Vec::new();
    for n in &names {
        if let Probe::Seen { granted, .. } = probe_with(&mut WinScm, n) {
            if granted & 0x20 != 0 {
                wp.push(n.clone());
                assert_eq!(judge_service(&probe_with(&mut WinScm, n)), Err(CODE_SVC_UNSAFE), "{n}: 자기 시험이 WP를 잡으면 SD 틀림");
            }
        }
    }
    assert!(!wp.is_empty(), "일반 사용자에게 WP가 열리는 서비스 ≥1(K6 — 16개)");
}

#[test]
fn w3_impersonating_thread_is_unverified() {
    assert_ne!(unsafe { ImpersonateSelf(SecurityImpersonation) }, 0, "흉내 시작");
    let p = probe_with(&mut WinScm, "EventLog");
    assert_ne!(unsafe { RevertToSelf() }, 0, "흉내 끝");
    assert_eq!(p, Probe::Unreadable(ERROR_IMPERSONATING), "흉내 중이면 확인하지 않음(S16)");
    assert!(matches!(probe_with(&mut WinScm, "EventLog"), Probe::Seen { .. }), "긍정 전제: 흉내 끝나면 읽힘");
}
