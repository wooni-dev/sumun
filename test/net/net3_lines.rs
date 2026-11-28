// [NET-3] 재생 줄 나누기·다시 쓰기(사례 docs/ai/net3-cases.md M10·M17, net-cases N9·N11)
// 숨은 문자·제어 문자는 소스에 글자로 두지 않고 이스케이프·char::from_u32로 만든다(NET-T O26).
use sumun::core::collector::{event_line, LineSplitter, MAX_LINE};
use sumun::core::netconn::RawEvent;

const GOOD: &str = r#"{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":4,"data":{"ProcessID":"5000","ImageName":"\\Device\\HarddiskVolume9\\Test\\curl.exe"}}"#;
const GOOD2: &str = r#"{"provider":"Microsoft-Windows-DNS-Client","id":3008,"header_pid":5000,"data":{"QueryName":"example.com","QueryResults":"192.0.2.10;"}}"#;

fn lines(sp: &mut LineSplitter, b: &[u8]) -> Vec<String> {
    sp.push(b)
}

#[test]
fn l1_line_split_across_writes_comes_out_once() {
    let mut sp = LineSplitter::new(MAX_LINE);
    let (a, b) = GOOD.split_at(GOOD.len() / 2);
    assert_eq!(lines(&mut sp, a.as_bytes()), Vec::<String>::new(), "반쪽은 아직 줄 아님");
    let got = lines(&mut sp, format!("{b}\n").as_bytes());
    assert_eq!(got, vec![GOOD.to_string()], "나머지가 오면 정확히 한 줄");
    let two = lines(&mut sp, format!("{GOOD}\n{GOOD2}\n").as_bytes());
    assert_eq!(two, vec![GOOD.to_string(), GOOD2.to_string()], "한 번에 두 줄");
}

#[test]
fn l2_crlf_like_lf_and_empty_lines_dropped() {
    let mut sp = LineSplitter::new(MAX_LINE);
    let got = lines(&mut sp, format!("{GOOD}\r\n\n\r\n{GOOD2}\n").as_bytes());
    assert_eq!(got, vec![GOOD.to_string(), GOOD2.to_string()], "CRLF = LF, 빈 줄 없음");
}

#[test]
fn l3_bom_only_at_stream_start() {
    let mut sp = LineSplitter::new(MAX_LINE);
    let got = lines(&mut sp, format!("\u{feff}{GOOD}\n\u{feff}{GOOD2}\n").as_bytes());
    assert_eq!(got.len(), 2, "줄 두 개: {got:?}");
    assert_eq!(got[0], GOOD, "처음 BOM은 뺌");
    assert!(event_line(&got[0]).is_some(), "처음 줄은 이벤트");
    assert!(event_line(&got[1]).is_none(), "중간 BOM은 빼지 않아 이벤트가 아님");
}

#[test]
fn l4_invalid_utf8_line_dropped_and_following_line_kept() {
    let mut sp = LineSplitter::new(MAX_LINE);
    let mut b = Vec::new();
    b.extend_from_slice(b"{\"provider\":\"\xff\xfe\"}\n");
    b.extend_from_slice(GOOD.as_bytes());
    b.push(b'\n');
    let got = lines(&mut sp, &b);
    assert_eq!(got, vec![GOOD.to_string()], "깨진 줄 뒤 정상 줄");
    assert_eq!(sp.dropped(), 1, "깨진 줄 1개를 셈");
}

#[test]
fn l5_oversize_line_dropped_without_buffering_it() {
    let mut sp = LineSplitter::new(MAX_LINE);
    let chunk = vec![b'a'; 16 * 1024];
    let mut max_buf = 0;
    for _ in 0..(MAX_LINE / chunk.len() + 8) {
        assert_eq!(lines(&mut sp, &chunk), Vec::<String>::new());
        max_buf = max_buf.max(sp.buffered());
    }
    let got = lines(&mut sp, format!("\n{GOOD}\n").as_bytes());
    assert_eq!(got, vec![GOOD.to_string()], "거대 줄 뒤 정상 줄만");
    assert_eq!(sp.dropped(), 1, "거대 줄 1개를 셈");
    assert!(max_buf <= MAX_LINE, "담아 둔 바이트 {max_buf} ≤ {MAX_LINE}");
    // 긍정 전제: 상한 딱 그 길이의 줄은 받음(이벤트가 아니어도 줄로는 나옴)
    let exact = "b".repeat(MAX_LINE);
    assert_eq!(lines(&mut sp, format!("{exact}\n").as_bytes()), vec![exact]);
}

#[test]
fn l6_event_line_rejects_non_events_and_injected_separators() {
    assert!(event_line(GOOD).is_some(), "긍정 전제: 정상 줄");
    let cr = GOOD.replacen("\"id\":1", "\"id\":1}\r{\"x\":1", 1);
    let ctl = |c: u32| GOOD.replacen("curl.exe", &format!("cu{}rl.exe", char::from_u32(c).unwrap()), 1);
    let bad = vec![
        cr,
        ctl(0x0d),
        ctl(0x0b),
        ctl(0x0c),
        ctl(0x00),
        format!("{GOOD} trailing"),
        format!("{GOOD}{GOOD}"),
        "[]".to_string(),
        r#"{"provider":1}"#.to_string(),
        GOOD.replacen("\"data\"", "\"extra\":1,\"data\"", 1),
        String::new(),
    ];
    for b in bad {
        assert!(event_line(&b).is_none(), "이벤트 아님: {:?}", b);
    }
}

#[test]
fn l7_output_is_one_printable_ascii_line_and_round_trips() {
    // 이스케이프된 줄바꿈·U+2028·U+202E·한글이 든 값
    let tricky = GOOD.replacen("curl.exe", r"a\nb\u2028c\u202ed한.exe", 1);
    let want = RawEvent::from_json_line(&tricky).expect("입력 자체는 이벤트");
    let out = event_line(&tricky);
    assert!(out.is_some(), "이벤트로 다시 씀");
    let out = out.unwrap();
    assert!(out.bytes().all(|b| (0x20..=0x7e).contains(&b)), "출력은 보이는 ASCII만: {out:?}");
    assert_eq!(RawEvent::from_json_line(&out), Some(want.clone()), "다시 풀면 같은 이벤트");
    assert!(want.data["ImageName"].contains('\n'), "긍정 전제: 값 안에 줄바꿈이 있음");
}
