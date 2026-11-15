// [CORE-4b] 허용 이름 목록 — 목록 해석·맞춤·파일 읽기 (core4b-cases.md A1~A8·A16·A18~A22·A24·A27, 결정 M1~M5·M8~M13)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
// 파일 실험은 %TEMP% 아래 이 테스트만의 폴더에서 한다 — 실제 %LOCALAPPDATA%\sumun\은 건드리지 않는다.
use std::ffi::OsString;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use sumun::core::allow::{Allow, Settings, MAX_BYTES};

fn parsed(json: &str) -> Allow {
    let r = Allow::parse(json.as_bytes());
    assert_eq!(r.is_ok(), true, "읽혀야 함: {json}");
    r.unwrap_or_default()
}

static N: AtomicU32 = AtomicU32::new(0);

// 이 테스트만의 빈 LOCALAPPDATA 대역 폴더
fn temp_lad() -> PathBuf {
    let d = std::env::temp_dir().join(format!("sumun-allow-test-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

fn with_file(bytes: &[u8]) -> PathBuf {
    let d = temp_lad();
    fs::create_dir_all(d.join("sumun")).unwrap();
    fs::write(d.join("sumun").join("settings.json"), bytes).unwrap();
    d
}

fn load(d: &PathBuf) -> Settings {
    Settings::load(Some(d.clone().into_os_string()))
}

#[test]
fn m1_m2_a1_a2_a6_a7_suffix_and_exact_matching_keep_label_edges() {
    let a = parsed(r#"{"allow":["*.nip.io","myapp.test"]}"#);
    for n in ["a.nip.io", "127.0.0.1.nip.io", "a.b.c.nip.io", "myapp.test"] {
        assert_eq!(a.matches(n), true, "맞아야 함: {n}");
    }
    for n in ["nip.io", "evilnip.io", "nip.io.evil.com", "xnip.io", "xmyapp.test", "a.myapp.test", "myapp.test.evil.com", "myapp", "test"] {
        assert_eq!(a.matches(n), false, "맞으면 안 됨: {n}");
    }
}

#[test]
fn m4_a4_list_entries_are_lowercased_and_lose_one_trailing_dot() {
    let a = parsed(r#"{"allow":["MyApp.Test.","*.NIP.IO"]}"#);
    assert_eq!(a.matches("myapp.test"), true);
    assert_eq!(a.matches("x.nip.io"), true);
    assert_eq!(a.len(), 2);
}

#[test]
fn m3_m5_a5_a8_one_bad_entry_makes_the_whole_file_unreadable() {
    // 긍정 전제: 좋은 항목만이면 읽힌다
    assert_eq!(parsed(r#"{"allow":["good.test"]}"#).matches("good.test"), true);
    let long = "a".repeat(254);
    let bad = [
        "*", "*.", ".nip.io", "a*.b", "**.x", "*.*.x", "a.*.b", "*x.test", " myapp.test ", "my app.test", "myapp.test\u{0}", "한글.test", "ｌｖｈ.me", "",
        "a..b", "..", "localhost", "LOCALHOST", "app.localhost", "*.localhost", "127.0.0.1", "0x7f000001", "1.2.3.4", "[::1]", "::1", "x.123", "*.123",
        long.as_str(), "a/b", "a:80", "user@a.test", "%61.test",
    ];
    for b in bad {
        let json = serde_json::json!({ "allow": ["good.test", b] }).to_string();
        assert_eq!(Allow::parse(json.as_bytes()).is_err(), true, "틀린 항목이 있으면 파일 전체 거절: {b:?}");
    }
}

#[test]
fn m10_m11_a19_a20_json_shape_and_encoding() {
    // 읽혀야 하는 것
    let bom = [b"\xEF\xBB\xBF".as_slice(), br#"{"allow":["lvh.me"]}"#].concat();
    assert_eq!(Allow::parse(&bom).map(|a| a.matches("lvh.me")), Ok(true), "UTF-8 BOM은 떼고 읽음(M10)");
    assert_eq!(parsed(r#"{"allow":["a.test"],"theme":"dark","x":{"y":[1,2]}}"#).matches("a.test"), true, "모르는 키는 무시(M11)");
    assert_eq!(parsed(r#"{"allow":[]}"#).len(), 0, "빈 목록");
    // 깨진 파일
    let utf16: Vec<u8> = [0xFFu8, 0xFE].into_iter().chain(r#"{"allow":["lvh.me"]}"#.encode_utf16().flat_map(|u| u.to_le_bytes())).collect();
    let broken: Vec<Vec<u8>> = vec![
        br#"{"allow":["a.test"],"allow":["b.test"]}"#.to_vec(),
        utf16,
        b"{\"allow\":[\"a.\xFFtest\"]}".to_vec(),
        b"".to_vec(),
        b"   ".to_vec(),
        b"{}".to_vec(),
        br#"{"allow":null}"#.to_vec(),
        br#"{"allow":"lvh.me"}"#.to_vec(),
        br#"{"allow":{"lvh.me":true}}"#.to_vec(),
        br#"{"allow":["lvh.me",1]}"#.to_vec(),
        br#"["lvh.me"]"#.to_vec(),
        br#"{"Allow":["lvh.me"]}"#.to_vec(),
        br#"{"allow":["lvh.me"]"#.to_vec(),
        br#"{"allow":["lvh.me",]}"#.to_vec(),
        b"// c\n{\"allow\":[\"lvh.me\"]}".to_vec(),
        br#"{"allow":["lvh.me"]}{"allow":[]}"#.to_vec(),
        br#"{"allow":NaN}"#.to_vec(),
    ];
    for b in broken {
        assert_eq!(Allow::parse(&b).is_err(), true, "깨진 파일: {:?}", String::from_utf8_lossy(&b));
    }
}

#[test]
fn m8_a16_odd_localappdata_values_are_unreadable_at_once() {
    // 긍정 전제: 드라이브 문자로 시작하는 절대 경로의 올바른 파일은 읽힌다
    let ok = with_file(br#"{"allow":["lvh.me"]}"#);
    assert_eq!(load(&ok).allow().matches("lvh.me"), true, "전제: 올바른 경로·파일");
    let t = Instant::now();
    let odd = [
        None,
        Some(""),
        Some("rel-lad"),
        Some(r"\\127.0.0.1\nosuchshare"),
        Some(r"\\.\pipe"),
        Some(r"\\?\C:\Windows"),
        Some(r"C:rel"),
        Some(r"/tmp"),
        Some(r"\Windows"),
    ];
    for v in odd {
        let s = Settings::load(v.map(OsString::from));
        assert_eq!(s, Settings::Unreadable, "LOCALAPPDATA={v:?}");
    }
    assert_eq!(t.elapsed() < Duration::from_secs(1), true, "곧바로(파이프·공유를 열지 않음): {:?}", t.elapsed());
}

#[test]
fn m12_a21_a24_missing_is_not_unreadable_and_load_creates_nothing() {
    let empty = temp_lad();
    assert_eq!(load(&empty), Settings::Missing, "sumun 폴더 없음");
    assert_eq!(empty.join("sumun").exists(), false, "앱이 폴더를 만들지 않음(A24)");
    let folder_only = temp_lad();
    fs::create_dir_all(folder_only.join("sumun")).unwrap();
    assert_eq!(load(&folder_only), Settings::Missing, "폴더만 있고 파일 없음");
    let dir_as_file = temp_lad();
    fs::create_dir_all(dir_as_file.join("sumun").join("settings.json")).unwrap();
    assert_eq!(load(&dir_as_file), Settings::Unreadable, "settings.json이 폴더");
    assert_eq!(load(&with_file(br#"{"allow":"lvh.me"}"#)), Settings::Unreadable, "깨진 JSON");
    // 긍정 전제
    let good = with_file(br#"{"allow":["lvh.me","*.nip.io"]}"#);
    assert_eq!(load(&good).allow().len(), 2);
    let before = fs::read(good.join("sumun").join("settings.json")).unwrap();
    let _ = load(&good);
    assert_eq!(fs::read(good.join("sumun").join("settings.json")).unwrap(), before, "읽기만 함");
}

#[test]
fn m9_a18_size_cap_64kib() {
    let body = br#"{"allow":["lvh.me"]}"#;
    let pad = |total: u64| {
        let mut v = body.to_vec();
        v.resize(total as usize, b' ');
        v
    };
    assert_eq!(MAX_BYTES, 64 * 1024);
    assert_eq!(load(&with_file(&pad(MAX_BYTES))).allow().matches("lvh.me"), true, "상한과 같은 크기는 읽힘");
    assert_eq!(load(&with_file(&pad(MAX_BYTES + 1))), Settings::Unreadable, "상한 + 1바이트는 읽지 못함");
    // 파일 만들기(50MB 쓰기)는 재는 구간 밖에서 — load만 잰다(O43)
    let big = with_file(&pad(50 * 1024 * 1024));
    let t = Instant::now();
    assert_eq!(load(&big), Settings::Unreadable, "50MB");
    assert_eq!(t.elapsed() < Duration::from_millis(500), true, "큰 파일도 상한까지만 읽음: {:?}", t.elapsed());
}

#[test]
fn m13_a19_a27_status_is_fixed_text_without_content_or_on_off_words() {
    let three = with_file(br#"{"allow":["lvh.me","*.nip.io","myapp.test"]}"#);
    let broken = with_file(br#"{"allow":"lvh.me"}"#);
    let cases = [(load(&temp_lad()), "허용 이름 없음"), (load(&three), "허용 이름 3개"), (load(&broken), "설정을 읽지 못함")];
    for (s, want) in cases {
        let st = s.status();
        assert_eq!(st, want, "{s:?}");
        assert_eq!(st.contains("켜짐") || st.contains("꺼짐") || st.contains("lvh.me") || st.contains("sumun") || st.contains('\\'), false, "고정 문구만: {st}");
    }
}
