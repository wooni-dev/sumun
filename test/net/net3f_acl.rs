// [NET-3f] 기록 키 권한 스스로 확인(사례 docs/ai/net3f-cases.md F1~F20·F22, net3e-cases R1·R2·R21. 결정 D-F1~D-F5·D-F7~D-F9).
// 판정은 SDDL 글자·받은 권한을 넣는 순수 함수로, 차례는 가짜 저장소로, 실제 레지스트리는 HKCU 시험 키와 HKLM 읽기만으로 본다
// (HKLM에는 쓰지 않음 — 실제 HKLM 받은 권한에 기대는 단언은 "일반 권한 실행" 전제 하나뿐 — F14).
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sumun::core::key_acl::{judge_granted, judge_keys, judge_sddl, Kind, Probe};
use sumun::core::reg_store::{probe_key, RegStore};
use sumun::core::trace_record::{
    encode_value, parse_value, Record, StartOutcome, StopResult, Store, Tracer, Value, CODE_FULL, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED, CODE_UNREADABLE,
    CODE_UNWRITABLE, REG_MULTI_SZ, VALUE_NAME,
};
use windows_sys::Win32::Security::{ImpersonateSelf, RevertToSelf, SecurityImpersonation};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteKeyW, RegDeleteTreeW, RegOpenKeyExW, RegQueryValueExW, RegRenameKey, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
    KEY_ALL_ACCESS, KEY_QUERY_VALUE, REG_OPTION_NON_VOLATILE,
};

const SVC: &str = "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const SVC_LOWER: &str = "s-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887";
const OTHER_SVC: &str = "S-1-5-80-3088073201-1464728630-1879813800-1107566885-823218052";
const TRUSTED_INSTALLER: &str = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
const MACHINE_USER: &str = "S-1-5-21-147334141-197386977-3061153695-1001";
const CAPABILITY: &str = "S-1-15-3-1024-1065365936-1281604716-3511738428-1654721687-432734479-3232135806-4053264122-3456934681";
const A: &str = "sumun-collector-1234-0a1b2c3d";
const B: &str = "sumun-collector-77-ffffffff";

// R1 허용 판(net3e R1 긍정 전제) + 덧붙일 ACE
fn params(extra: &str) -> String {
    format!("O:BAG:SYD:PAI(A;;KA;;;SY)(A;;KA;;;BA)(A;;0x20003;;;{SVC})(A;;KR;;;BU){extra}")
}

// 실제 서비스 키 모양(net3f K1 — 550개, 208개)
fn service_550() -> String {
    format!("O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;{CAPABILITY})")
}
fn service_208() -> String {
    format!("O:SYG:SYD:(A;CI;KR;;;BU)(A;CI;KA;;;BA)(A;CI;KA;;;SY)(A;;KA;;;SY)(A;CIIO;KA;;;CO)(A;CI;KR;;;AC)(A;CI;KR;;;{CAPABILITY})")
}
// 실제 Security 모양(net3f K3 — 5개)
const SECURITY_5: &str = "O:SYG:SYD:AI(A;ID;KA;;;SY)(A;CIIOID;GA;;;SY)(A;ID;KR;;;BA)(A;CIIOID;GXGR;;;BA)(A;ID;KR;;;BU)(A;CIIOID;GXGR;;;BU)";

fn ok(k: Kind, s: &str) {
    assert_eq!(judge_sddl(k, s), Ok(()), "{k:?} 허용이어야: {s}");
}
fn no(k: Kind, s: &str) {
    assert!(judge_sddl(k, s).is_err(), "{k:?} 거부여야: {s}");
}

#[test]
fn f1_parameters_writers_are_only_system_admins_and_service_value_write() {
    let p = Kind::Parameters;
    // 긍정 전제(R1): 허용 판, OS 정규형 판, 소문자 서비스 SID 판
    ok(p, &params(""));
    ok(p, &format!("O:BAG:SYD:PAI(A;;KA;;;SY)(A;;KA;;;BA)(A;;CCDCRC;;;{SVC})(A;;KR;;;BU)"));
    ok(p, &format!("O:BAG:SYD:PAI(A;;KA;;;SY)(A;;KA;;;BA)(A;;0x20003;;;{SVC_LOWER})(A;;KR;;;BU)"));
    // 금지 목록 밖 주체도 쓰기 0(F1)
    for who in ["SU", "S-1-5-80-0", OTHER_SVC, TRUSTED_INSTALLER, "LA", MACHINE_USER, "AC", CAPABILITY, "RC", "WR", "NS", "LS", "IU", "AU", "BU", "WD", "S-1-5-19", "CO", "OW", "AN"] {
        no(p, &params(&format!("(A;;KW;;;{who})")));
        no(p, &params(&format!("(A;;DC;;;{who})")));
    }
    // 서비스 SID는 값 읽기·쓰기만(R1)
    for r in ["LC", "WP", "SD", "WD", "WO", "KW", "KA", "GA", "GW", "0x4", "0x20", "0x10000", "0x40000", "0x80000"] {
        no(p, &params(&format!("(A;;{r};;;{SVC})")));
    }
    // R21: 읽기 계열만 준 주체는 허용(긍정 전제)
    for ace in ["(A;;KR;;;AC)", "(A;;KR;;;LS)", "(A;;KR;;;AU)", "(A;;CCSWRPRC;;;IU)", "(A;;KR;;;WD)"] {
        ok(p, &params(ace));
    }
    ok(p, &params(&format!("(A;;KR;;;{CAPABILITY})")));
}

#[test]
fn f2_rights_notation_letters_hex_generic_and_unknown_bits() {
    for k in [Kind::Parameters, Kind::Service, Kind::Security] {
        let base = if k == Kind::Parameters { params("") } else { "O:SYG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)".to_string() };
        for r in ["DC", "LC", "WP", "SD", "WD", "WO", "FW", "FA", "GW", "GA", "KW", "KA", "0x2", "0X2", "0x4", "0x20", "0x10000", "0x40000", "0x80000", "0x20006",
            "0xF003F", "0xf003f", "DCRC", "CCDCLCSWRPRC"]
        {
            no(k, &format!("{base}(A;;{r};;;LS)"));
        }
        // D-F7: 읽기·쓰기 어디에도 없는 비트도 쓰기로 봄
        for r in ["0x40", "0x80", "0x100", "0x100000", "0x1000000", "0x2000000", "DT", "LO", "CR", "FR", "FX"] {
            no(k, &format!("{base}(A;;{r};;;LS)"));
        }
        // 모르는 권한 글자·망가진 16진은 거부
        for r in ["ZZ", "K", "0x", "0xG1", "KRX"] {
            no(k, &format!("{base}(A;;{r};;;BU)"));
        }
        // 읽기 계열은 허용(긍정 전제)
        for r in ["KR", "KX", "GR", "GX", "0x20019", "CC", "SW", "RP", "RC", "CCSWRPRC", "GXGR", "0x1"] {
            ok(k, &format!("{base}(A;;{r};;;LS)"));
        }
    }
    // 같은 보안 설명자의 다른 표기는 판정이 같음(K5)
    let p = Kind::Parameters;
    assert_eq!(judge_sddl(p, &params(&format!("(A;;0x20006;;;{SVC})"))).is_ok(), judge_sddl(p, &params(&format!("(A;;KW;;;{SVC})"))).is_ok());
    assert!(judge_sddl(p, &params("(A;;0xF003F;;;LS)")).is_err() && judge_sddl(p, &params("(A;;KA;;;LS)")).is_err());
}

#[test]
fn f3_sid_notation_is_normalized_and_right_letters_are_not_sids() {
    let p = Kind::Parameters;
    for who in ["LS", "S-1-5-19", "s-1-5-19", "S-1-5-0x13", "S-1-5-019", "ls", "Ls"] {
        no(p, &params(&format!("(A;;KA;;;{who})")));
    }
    no(p, &params("(A;;WD;;;BU)")); // BU에 WRITE_DAC
    no(p, &params("(A;;KW;;;RC)")); // RESTRICTED CODE에 쓰기
    ok(p, &params("(A;;RC;;;WD)")); // Everyone에 읽기 제어만(긍정 전제)
    // 주인 표기도 정규화: 전체 SID SY·BA는 허용(긍정 전제)
    ok(p, &params("").replacen("O:BA", "O:S-1-5-32-544", 1));
    ok(p, &params("").replacen("O:BA", "O:S-1-5-18", 1));
    ok(p, &params("").replacen("O:BA", "O:s-1-5-0x12", 1));
    // 망가진 SID는 거부
    for who in ["S-1-5-", "S-1-5", "S-1--5-19", "S-1-5-19-", "S-1-5-99999999999", "S-X-5-19", "S-1-5-1 9", "1-5-19", "S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887x"] {
        no(p, &params(&format!("(A;;KR;;;{who})")));
    }
}

#[test]
fn f4_ace_types_conditional_object_unknown_and_broken() {
    let p = Kind::Parameters;
    no(p, &params("(XA;;KA;;;WD;(Exists WIN://SYSAPPID))"));
    no(p, &params("(XA;;KW;;;LS;(Member_of {SID(WD)}))"));
    no(p, &params("(OA;;KA;00000000-0000-0000-0000-000000000001;;LS)"));
    no(p, &params("(ZA;;KA;00000000-0000-0000-0000-000000000001;;LS;(Exists x))"));
    ok(p, &params("(XA;;KR;;;BU;(Exists x))")); // 조건이 있어도 읽기 계열만(긍정 전제)
    // 모르는 종류·DACL 안의 감사·레이블·망가진 ACL
    for bad in ["(AU;SA;KA;;;WD)", "(ML;;NW;;;HI)", "(Q;;KA;;;SY)", "(A;;KA;;SY)", "(A;;KA)", "(A;;KA;;;SY", "(A;;KA;;;SY))", "((A;;KA;;;SY)", "(A;;KA;;;SY)x"] {
        no(p, &params(bad));
    }
    // 모르는 플래그
    no(p, &params("(A;ZZ;KR;;;BU)"));
    ok(p, &params("(A;OICINPID;KR;;;BU)"));
}

#[test]
fn f5_deny_aces_never_count_as_protection() {
    let p = Kind::Parameters;
    no(p, &params("(A;;KA;;;LS)(D;;KW;;;LS)"));
    no(p, &params("(D;;KW;;;LS)(A;;KA;;;LS)"));
    no(p, &params("(D;;KA;;;S-1-5-80-0)(A;;KA;;;LS)"));
    no(p, &params("(D;;KA;;;LS)(A;;KA;;;LS)")); // D-F3 (가)
    no(p, &params("(OD;;KA;00000000-0000-0000-0000-000000000001;;LS)(A;;KA;;;LS)"));
    // 허용 주체 밖을 겨눈 거부는 그대로 허용(긍정 전제)
    ok(p, &params("(D;;KA;;;AN)"));
    ok(p, &format!("O:BAG:SYD:PAI(D;;KA;;;AN)(A;;KA;;;SY)(A;;KA;;;BA)(A;;0x20003;;;{SVC})"));
}

#[test]
fn f6_owner_must_be_system_or_admins() {
    let p = Kind::Parameters;
    let dacl = format!("D:PAI(A;;KA;;;SY)(A;;KA;;;BA)(A;;0x20003;;;{SVC})(A;;KR;;;BU)");
    for owner in ["LS", "S-1-5-19", SVC, "BU", TRUSTED_INSTALLER, MACHINE_USER, "AU", "CO", "OW", "LA"] {
        no(p, &format!("O:{owner}G:SY{dacl}"));
        no(Kind::Service, &format!("O:{owner}G:SYD:P(A;;KA;;;SY)"));
    }
    no(p, "O:LSD:P(A;;KA;;;SY)(A;;RC;;;OW)");
    no(p, "O:LSD:P(A;;KA;;;OW)");
    no(p, &format!("G:SY{dacl}")); // 주인 없음
    no(p, &dacl);
    // 긍정 전제
    ok(p, &format!("O:SYG:SY{dacl}"));
    ok(p, &format!("O:BAG:SY{dacl}"));
    ok(p, &format!("O:BAG:SYD:PAI(A;;KA;;;SY)(A;;KA;;;OW)(A;;0x20003;;;{SVC})"));
    ok(p, &format!("O:BAG:LS{dacl}")); // 그룹 칸은 판정에 영향 없음
    ok(p, &format!("O:BA{dacl}")); // 그룹 칸 없음
}

#[test]
fn f7_null_or_missing_dacl_is_rejected_empty_dacl_is_not() {
    for k in [Kind::Parameters, Kind::Service, Kind::Security] {
        no(k, "O:BAD:NO_ACCESS_CONTROL");
        no(k, "O:BA");
        no(k, "O:BAG:SY");
        no(k, "O:SYG:SYD:AINO_ACCESS_CONTROL");
        no(k, "O:SYG:SYD:PNO_ACCESS_CONTROL(A;;KR;;;BU)");
        no(k, "O:SYG:SYS:(ML;;NW;;;HI)");
        ok(k, "O:SYG:SYD:P"); // 빈 DACL(긍정 전제)
        ok(k, "O:SYG:SYD:");
    }
}

#[test]
fn f8_inherit_only_aces_and_creator_owner() {
    for k in [Kind::Parameters, Kind::Service, Kind::Security] {
        let base = if k == Kind::Parameters { params("") } else { "O:SYG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)".to_string() };
        no(k, &format!("{base}(A;CIIO;KA;;;LS)"));
        no(k, &format!("{base}(A;CIIO;GA;;;BU)"));
        no(k, &format!("{base}(A;OICIIO;GW;;;{SVC})"));
        no(k, &format!("{base}(A;;KA;;;CO)")); // 상속 전용이 아닌 CO 쓰기
        ok(k, &format!("{base}(A;CIIOID;GA;;;SY)(A;CIIOID;GXGR;;;BU)")); // 상속 전용 G* 읽기·허용 주체
    }
    // D-F2 (가): 상속 전용 CO는 서비스 키·Security만 허용
    no(Kind::Parameters, &params("(A;CIIOID;KA;;;CO)"));
    no(Kind::Parameters, &params("(A;CIIO;KA;;;CO)"));
    ok(Kind::Service, &service_550());
    ok(Kind::Service, &service_208());
    ok(Kind::Security, &service_550());
    ok(Kind::Security, SECURITY_5);
    ok(Kind::Security, "O:SYG:SYD:P(A;;KA;;;SY)(A;CIIO;KA;;;CO)");
}

#[test]
fn f9_integrity_label_does_not_change_the_verdict() {
    let p = Kind::Parameters;
    no(p, "O:SYD:P(A;;KA;;;SY)(A;;KW;;;BU)S:(ML;;NW;;;SI)");
    ok(p, &format!("{}S:(ML;;NW;;;HI)", params("")));
    ok(p, &format!("{}S:AINO_ACCESS_CONTROL", params("")));
}

#[test]
fn f10_rights_add_up_across_aces_of_the_same_principal() {
    let p = Kind::Parameters;
    no(p, &format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;KR;;;{SVC})(A;;LC;;;{SVC})"));
    no(p, &params("(A;;KR;;;BU)(A;;DC;;;BU)"));
    no(p, &params(&format!("(A;;0x4;;;{SVC_LOWER})")));
    ok(p, &format!("O:BAG:SYD:P(A;;KA;;;SY)(A;;CCDCRC;;;{SVC})(A;;KR;;;{SVC})(A;;DC;;;{SVC_LOWER})"));
}

#[test]
fn f11_service_key_and_security_give_the_service_no_write() {
    for k in [Kind::Service, Kind::Security] {
        let base = service_550();
        for ace in [format!("(A;CI;KA;;;{SVC})"), "(A;;DC;;;SU)".into(), "(A;;LC;;;S-1-5-80-0)".into(), "(A;;WP;;;LS)".into(), "(A;;SD;;;AU)".into(),
            format!("(A;;KW;;;{SVC})"), format!("(A;;DC;;;{SVC})"), format!("(A;;0x20003;;;{SVC})")]
        {
            no(k, &format!("{base}{ace}"));
        }
        ok(k, &format!("{base}(A;;KR;;;{SVC})")); // Dnscache 꼴 — 서비스 SID 읽기만(긍정 전제)
    }
}

#[test]
fn f13_granted_rights_of_the_service_itself() {
    assert_eq!(judge_granted(Kind::Parameters, 0x2001B), Ok(()), "값 읽기·쓰기");
    assert_eq!(judge_granted(Kind::Parameters, 0x20019), Ok(()));
    assert_eq!(judge_granted(Kind::Parameters, 0), Ok(()));
    for g in [0x2001F, 0x2003B, 0x3001B, 0x6001B, 0xA001B, 0xF003F, 0x100000 | 0x2001B] {
        assert!(judge_granted(Kind::Parameters, g).is_err(), "Parameters {g:#x}");
    }
    for k in [Kind::Service, Kind::Security] {
        assert_eq!(judge_granted(k, 0x20019), Ok(()), "{k:?} 읽기");
        assert_eq!(judge_granted(k, 0), Ok(()));
        for g in [0x2001B, 0x20006, 0x2, 0x4, 0x20, 0x10000, 0x40000, 0x80000, 0xF003F] {
            assert!(judge_granted(k, g).is_err(), "{k:?} {g:#x}");
        }
    }
}

fn seen(sddl: &str, granted: u32) -> Probe {
    Probe::Seen { sddl: sddl.to_string(), granted }
}

#[test]
fn f12_f13_f20_judge_keys_reasons() {
    let svc_ok = seen(&service_550(), 0x20019);
    let sec_ok = seen(SECURITY_5, 0x20019);
    let par_ok = seen(&params(""), 0x2001B);
    // 긍정 전제
    assert_eq!(judge_keys(&svc_ok, &sec_ok, &par_ok), Ok(()));
    assert_eq!(judge_keys(&svc_ok, &Probe::Missing, &par_ok), Ok(()), "Security 없음은 보통(F12)");
    // 키 없음 = 읽지 못함(net3e R9 그대로)
    assert_eq!(judge_keys(&Probe::Missing, &Probe::Missing, &Probe::Missing), Err(CODE_UNREADABLE));
    assert_eq!(judge_keys(&svc_ok, &sec_ok, &Probe::Missing), Err(CODE_UNREADABLE));
    // 못 읽음(D-F8)
    for e in [5u32, 1018, 122, 1] {
        assert_eq!(judge_keys(&Probe::Unreadable(e), &sec_ok, &par_ok), Err(CODE_KEY_UNVERIFIED), "서비스 키 {e}");
        assert_eq!(judge_keys(&svc_ok, &Probe::Unreadable(e), &par_ok), Err(CODE_KEY_UNVERIFIED), "Security {e}");
        assert_eq!(judge_keys(&svc_ok, &sec_ok, &Probe::Unreadable(e)), Err(CODE_KEY_UNVERIFIED), "Parameters {e}");
    }
    // 해석이 틀림 / 받은 권한이 틀림 — 하나라도(D-F1 (다))
    assert_eq!(judge_keys(&seen(&format!("{}(A;;KW;;;LS)", service_550()), 0x20019), &sec_ok, &par_ok), Err(CODE_KEY_UNSAFE));
    assert_eq!(judge_keys(&seen(&service_550(), 0x20006 | 0x20019), &sec_ok, &par_ok), Err(CODE_KEY_UNSAFE), "해석 허용 + 받은 쓰기");
    assert_eq!(judge_keys(&svc_ok, &seen(SECURITY_5, 0x40000), &par_ok), Err(CODE_KEY_UNSAFE));
    assert_eq!(judge_keys(&svc_ok, &sec_ok, &seen(&params(""), 0x2001F)), Err(CODE_KEY_UNSAFE));
    assert_eq!(judge_keys(&svc_ok, &sec_ok, &seen(&params("(A;;KA;;;LS)"), 0x2001B)), Err(CODE_KEY_UNSAFE), "해석 거부 + 받은 권한 깨끗");
    assert_eq!(judge_keys(&svc_ok, &sec_ok, &seen("O:BAD:NO_ACCESS_CONTROL", 0x2001B)), Err(CODE_KEY_UNSAFE));
    // 이유 번호(F20): 서로 다르고 0x2000_0001~3과 다르며 고객 비트
    let codes = [CODE_UNREADABLE, CODE_UNWRITABLE, CODE_FULL, CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED];
    for (i, a) in codes.iter().enumerate() {
        assert_ne!(a & 0x2000_0000, 0);
        for b in &codes[i + 1..] {
            assert_ne!(a, b);
        }
    }
}

#[test]
fn f22_large_and_malformed_descriptors() {
    let p = Kind::Parameters;
    let many = params(&"(A;;KR;;;BU)".repeat(1000));
    let t = Instant::now();
    assert_eq!(judge_sddl(p, &many), Ok(()), "읽기 ACE 1,000개 더한 판은 허용");
    assert!(judge_sddl(p, &format!("{many}(A;;DC;;;BU)")).is_err(), "읽기 ACE 1,000개 뒤 쓰기 ACE 하나는 거부");
    assert!(t.elapsed() < Duration::from_millis(200), "ACE 1,000개 두 번: {:?}", t.elapsed());
    for bad in ["", "O:", "D:", "garbage", "O:BAD:P(", "O:BAD:P)", "O:BAO:SYD:P", "O:BAD:PD:P", "O:BAD:P(A;;KA;;;SY)G:SY", "O:\u{0}BAD:P", "O:BAD:P(A;;KA;;;SY)\u{FEFF}"] {
        no(p, bad);
    }
    // 크기 상한: 256KiB를 넘는 글자는 읽기 ACE뿐이어도 거부
    assert!(judge_sddl(p, &params(&"(A;;KR;;;BU)".repeat(30_000))).is_err(), "256KiB 넘는 글자는 거부");
}

// ---- 기록 차례(가짜 저장소) ----

#[derive(Default)]
struct St {
    value: Option<Vec<u8>>,
    check: Option<u32>,
    checks: usize,
    reads: usize,
    writes: usize,
}

#[derive(Clone, Default)]
struct Fake(Arc<Mutex<St>>);

impl Fake {
    fn with(names: &[&str]) -> Fake {
        let f = Fake::default();
        f.0.lock().unwrap().value = Some(encode_value(&names.iter().map(|s| s.to_string()).collect::<Vec<_>>()));
        f
    }
    fn set_check(&self, c: Option<u32>) {
        self.0.lock().unwrap().check = c;
    }
    fn counts(&self) -> (usize, usize, usize) {
        let s = self.0.lock().unwrap();
        (s.checks, s.reads, s.writes)
    }
    fn names(&self) -> Vec<String> {
        self.0.lock().unwrap().value.as_ref().map(|b| parse_value(7, b, false).unwrap()).unwrap_or_default()
    }
}

impl Store for Fake {
    fn read(&mut self) -> Result<Value, u32> {
        let mut s = self.0.lock().unwrap();
        s.reads += 1;
        Ok(match &s.value {
            None => Value::Missing,
            Some(b) => Value::Data(REG_MULTI_SZ, b.clone()),
        })
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), u32> {
        let mut s = self.0.lock().unwrap();
        s.writes += 1;
        s.value = Some(bytes.to_vec());
        Ok(())
    }
    fn check(&mut self) -> Result<(), u32> {
        let mut s = self.0.lock().unwrap();
        s.checks += 1;
        match s.check {
            Some(c) => Err(c),
            None => Ok(()),
        }
    }
}

#[derive(Default)]
struct Tr(Vec<String>);
impl Tracer for Tr {
    fn stop(&mut self, name: &str) -> StopResult {
        self.0.push(name.to_string());
        StopResult::Stopped
    }
}

#[test]
fn f15_every_path_checks_before_reading_stopping_or_writing() {
    for code in [CODE_KEY_UNSAFE, CODE_KEY_UNVERIFIED] {
        // ⓐ 서비스 시작 정리: load가 확인에서 멈춤 — 읽기·쓰기 0
        let f = Fake::with(&[A]);
        f.set_check(Some(code));
        let mut r = Record::new(Box::new(f.clone()), false);
        assert_eq!(r.load(), Err(code), "ⓐ load");
        assert!(!r.is_loaded());
        assert_eq!(f.counts(), (1, 0, 0), "ⓐ 확인 1·읽기 0·쓰기 0");
        // ⓑ 정리가 읽지 못했던 판의 첫 앱 연결 / ⓒ 둘째·셋째 연결
        let mut t = Tr::default();
        let mut made = 0;
        for i in 0..3 {
            assert_eq!(r.start(&mut t, B, &mut || {
                made += 1;
                StartOutcome::Started
            }), Err(code), "ⓑⓒ 연결 {i}");
        }
        assert_eq!((made, t.0.len()), (0, 0), "StartTrace 0·STOP 0");
        assert_eq!(f.counts(), (4, 0, 0), "연결마다 확인 1, 읽기·쓰기 0");
        assert_eq!(f.names(), vec![A.to_string()], "기록 그대로");
        // ⓓ cleanup 없이 serve가 만든 기록(바로 start)
        let f = Fake::with(&[A]);
        f.set_check(Some(code));
        let mut r = Record::new(Box::new(f.clone()), false);
        let mut t = Tr::default();
        assert_eq!(r.start(&mut t, B, &mut || StartOutcome::Started), Err(code), "ⓓ");
        assert_eq!((f.counts(), t.0.len()), ((1, 0, 0), 0));
    }
    // 긍정 전제: 허용이면 net3e 흐름 그대로
    let f = Fake::with(&[A]);
    let mut r = Record::new(Box::new(f.clone()), false);
    assert_eq!(r.load(), Ok(()));
    let mut t = Tr::default();
    r.cleanup(&mut t, &|| false);
    let mut made = 0;
    assert_eq!(r.start(&mut t, B, &mut || {
        made += 1;
        StartOutcome::Started
    }), Ok(()));
    assert_eq!((t.0.clone(), made), (vec![A.to_string()], 1), "기록된 이름 STOP 1·시작 1");
    assert_eq!(f.names(), vec![B.to_string()]);
}

#[test]
fn f16_recheck_on_every_start_and_recover() {
    // 첫 연결 틀림 → 고친 뒤 다음 연결에서 정리·시작
    let f = Fake::with(&[A]);
    f.set_check(Some(CODE_KEY_UNSAFE));
    let mut r = Record::new(Box::new(f.clone()), false);
    assert_eq!(r.load(), Err(CODE_KEY_UNSAFE));
    let mut t = Tr::default();
    assert_eq!(r.start(&mut t, B, &mut || StartOutcome::Started), Err(CODE_KEY_UNSAFE));
    f.set_check(None);
    let mut made = 0;
    assert_eq!(r.start(&mut t, B, &mut || {
        made += 1;
        StartOutcome::Started
    }), Ok(()));
    assert_eq!((t.0.clone(), made), (vec![A.to_string()], 1), "회복: 정리 1·시작 1");
    assert_eq!(f.counts().0, 3, "확인 = 서비스 시작 1 + 시작 시도 2(안 읽은 판도 시작마다 1번)");
    // 허용 → 시작 → 끝 → 틀림으로 바뀜 → 다음 시작 0
    r.end(&mut t, B);
    f.set_check(Some(CODE_KEY_UNVERIFIED));
    let mut made = 0;
    assert_eq!(r.start(&mut t, A, &mut || {
        made += 1;
        StartOutcome::Started
    }), Err(CODE_KEY_UNVERIFIED));
    assert_eq!(made, 0);
    // 붙기·떨어지기 200번: 확인 수 ≤ 시작 시도 + 1
    let f = Fake::default();
    let mut r = Record::new(Box::new(f.clone()), false);
    r.load().unwrap();
    let mut t = Tr::default();
    for _ in 0..200 {
        r.start(&mut t, B, &mut || StartOutcome::Started).unwrap();
        r.end(&mut t, B);
    }
    assert_eq!(f.counts().0, 201);
}

// ---- 실제 레지스트리(HKCU 시험 키, HKLM 읽기만) ----

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

const TEST_HEAD: &str = "sumun-net3f-test";

struct TestKey(String);
impl TestKey {
    fn new(tag: &str) -> TestKey {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        TestKey(format!(r"Software\{TEST_HEAD}-{}-{nanos}-{tag}", std::process::id()))
    }
    fn create(&self, sub: &str) {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&format!(r"{}\{sub}", self.0));
        let r = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, std::ptr::null(), REG_OPTION_NON_VOLATILE, KEY_ALL_ACCESS, std::ptr::null(), &mut h, std::ptr::null_mut()) };
        assert_eq!(r, 0, "시험 키 만들기 {sub}");
        unsafe { RegCloseKey(h) };
    }
    fn exists(&self) -> bool {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&self.0);
        let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, KEY_QUERY_VALUE, &mut h) };
        if r == 0 {
            unsafe { RegCloseKey(h) };
        }
        r == 0
    }
    fn value_len(&self, sub: &str) -> Option<u32> {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&format!(r"{}\{sub}", self.0));
        if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, KEY_QUERY_VALUE, &mut h) } != 0 {
            return None;
        }
        let name = wide(VALUE_NAME);
        let mut len = 0u32;
        let r = unsafe { RegQueryValueExW(h, name.as_ptr(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), &mut len) };
        unsafe { RegCloseKey(h) };
        (r == 0).then_some(len)
    }
    fn rename(&self, parent: &str, from: &str, to: &str) {
        let mut h: HKEY = std::ptr::null_mut();
        let w = wide(&format!(r"{}\{parent}", self.0));
        assert_eq!(unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, KEY_ALL_ACCESS, &mut h) }, 0);
        let (f, t) = (wide(from), wide(to));
        assert_eq!(unsafe { RegRenameKey(h, f.as_ptr(), t.as_ptr()) }, 0, "이름 바꾸기");
        unsafe { RegCloseKey(h) };
    }
    fn delete(&self) {
        let w = wide(&self.0);
        unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, w.as_ptr()) };
        let parent = wide("Software");
        let leaf = wide(self.0.trim_start_matches(r"Software\"));
        let mut h: HKEY = std::ptr::null_mut();
        if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, parent.as_ptr(), 0, KEY_ALL_ACCESS, &mut h) } == 0 {
            unsafe { RegDeleteKeyW(h, leaf.as_ptr()) };
            unsafe { RegCloseKey(h) };
        }
    }
}
impl Drop for TestKey {
    fn drop(&mut self) {
        self.delete();
    }
}

#[test]
fn f12_f13_probe_real_keys_read_only() {
    // HKLM 실제 서비스 키(읽기만): 일반 권한 실행 전제 — 받은 권한에 쓰기 없음
    let p = probe_key(HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Services\EventLog");
    let Probe::Seen { sddl, granted } = &p else { panic!("EventLog 보안 설명자 읽기: {p:?}") };
    assert!(sddl.starts_with("O:") && sddl.contains("D:"), "주인·DACL 글자: {sddl}");
    assert_eq!(granted & 0x2, 0, "전제: 일반 권한 실행(관리자 콘솔이 아님) — 받은 권한 {granted:#x}");
    assert_eq!(judge_sddl(Kind::Service, sddl), Ok(()), "실제 SCM 서비스 키 모양은 허용: {sddl}");
    assert_eq!(judge_granted(Kind::Service, *granted), Ok(()));
    // 없는 키 = Missing
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    assert_eq!(probe_key(HKEY_LOCAL_MACHINE, &format!(r"SYSTEM\CurrentControlSet\Services\{TEST_HEAD}-none-{nanos}")), Probe::Missing);
    // 내가 만든 HKCU 키: 주인이 나 — 받은 권한에 쓰기 계열이 다 있고 해석도 거부
    let k = TestKey::new("probe");
    k.create("svc");
    let p = probe_key(HKEY_CURRENT_USER, &format!(r"{}\svc", k.0));
    let Probe::Seen { sddl, granted } = &p else { panic!("HKCU 시험 키: {p:?}") };
    assert_eq!(granted & 0xF003F, 0xF003F, "주인인 나는 전체: {granted:#x}");
    assert!(judge_sddl(Kind::Service, sddl).is_err(), "주인이 사람 계정: {sddl}");
    drop(k);
}

#[test]
fn f17_f14_reg_store_checks_and_writes_the_same_key() {
    let k = TestKey::new("f17");
    k.create(r"svc\Parameters");
    assert!(k.exists(), "긍정 전제: 시험 도중 키가 있음");
    let par = format!(r"{}\svc\Parameters", k.0);
    // 실제 판정: 내 HKCU 키는 주인이 나 → 거부(서비스 키·Parameters 보안 설명자를 실제로 읽어 넘김)
    let mut s = RegStore::at(HKEY_CURRENT_USER, &par);
    assert_eq!(s.check(), Err(CODE_KEY_UNSAFE), "사람 계정 주인 키");
    // 판정에 넘기는 것: 서비스 키·Parameters는 Seen, Security는 없음
    let seen_by_judge: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = seen_by_judge.clone();
    let judge = move |a: &Probe, b: &Probe, c: &Probe| {
        let tag = |p: &Probe| match p {
            Probe::Missing => "없음".to_string(),
            Probe::Unreadable(e) => format!("못읽음{e}"),
            Probe::Seen { granted, .. } => format!("봄{:#x}", granted & 0x2),
        };
        log.lock().unwrap().push(format!("{}|{}|{}", tag(a), tag(b), tag(c)));
        Ok(())
    };
    assert_eq!(s.check_with(&judge), Ok(()));
    assert_eq!(seen_by_judge.lock().unwrap().clone(), vec!["봄0x2|없음|봄0x2".to_string()]);
    // 판정 뒤 Parameters를 old로 바꾸고 같은 이름 새 키 → 쓰기는 판정한 키(old)에, 새 키에는 0(K11)
    k.rename("svc", "Parameters", "old");
    k.create(r"svc\Parameters");
    s.write(&encode_value(&[A.to_string()])).expect("쓰기");
    assert_eq!(k.value_len(r"svc\Parameters"), None, "판정하지 않은 새 키에 값 없음");
    assert!(k.value_len(r"svc\old").is_some(), "판정한 키에 씀");
    assert_eq!(s.read(), Ok(Value::Data(REG_MULTI_SZ, encode_value(&[A.to_string()]))), "읽기도 판정한 키");
    // 다시 판정하면 지금 경로의 키를 붙잡음(긍정 전제 — 바꾸지 않은 판은 그 키에 씀)
    assert_eq!(s.check_with(&judge), Ok(()));
    s.write(&encode_value(&[B.to_string()])).expect("쓰기");
    assert!(k.value_len(r"svc\Parameters").is_some(), "다시 판정한 키에 씀");
    drop(s);
    k.delete();
    assert!(!k.exists(), "시험 키 지워짐(F14)");
}

#[test]
fn f18_impersonating_thread_is_not_judged() {
    let k = TestKey::new("f18");
    k.create(r"svc\Parameters");
    let mut s = RegStore::at(HKEY_CURRENT_USER, &format!(r"{}\svc\Parameters", k.0));
    let calls = Arc::new(Mutex::new(0usize));
    let c = calls.clone();
    let judge = move |_: &Probe, _: &Probe, _: &Probe| {
        *c.lock().unwrap() += 1;
        Ok(())
    };
    assert_ne!(unsafe { ImpersonateSelf(SecurityImpersonation) }, 0, "흉내 시작");
    let r = s.check_with(&judge);
    assert_ne!(unsafe { RevertToSelf() }, 0, "흉내 끝");
    assert_eq!((r, *calls.lock().unwrap()), (Err(CODE_KEY_UNVERIFIED), 0), "흉내 중: 판정 0·확인 못 함");
    assert_eq!((s.check_with(&judge), *calls.lock().unwrap()), (Ok(()), 1), "긍정 전제: 프로세스 토큰이면 판정 1번");
}
