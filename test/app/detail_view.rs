// [APP-1] 창으로 보내는 상세(DetailView) — 새 동작 (app-cases.md X10, 결정 Z19·N13)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use sumun::core::capture::{Body, BODY_KEEP};
use sumun::core::flow::Detail;
use sumun::core::view::{base64, view};

// 표준 base64(패딩 포함) 디코더 — 시험용
fn unb64(s: &str) -> Vec<u8> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        b'/' => 63,
        _ => 0,
    };
    let b = s.as_bytes();
    let mut out = Vec::new();
    for q in b.chunks(4) {
        if q.len() < 4 {
            break;
        }
        let n = (val(q[0]) as u32) << 18 | (val(q[1]) as u32) << 12 | (val(q[2]) as u32) << 6 | val(q[3]) as u32;
        out.push((n >> 16) as u8);
        if q[2] != b'=' {
            out.push((n >> 8) as u8);
        }
        if q[3] != b'=' {
            out.push(n as u8);
        }
    }
    out
}

#[test]
fn base64_is_standard_with_padding_and_roundtrips_every_byte() {
    assert_eq!(base64(b""), "");
    assert_eq!(base64(b"f"), "Zg==");
    assert_eq!(base64(b"fo"), "Zm8=");
    assert_eq!(base64(b"foo"), "Zm9v");
    assert_eq!(base64(&[0xff, 0xfe, 0x00]), "//4A");
    let all: Vec<u8> = (0..=255u8).cycle().take(1000).collect();
    assert_eq!(unb64(&base64(&all)), all, "0x00~0xFF 왕복");
}

fn body(bytes: &[u8]) -> Body {
    let mut b = Body::default();
    b.push(bytes);
    b
}

// Z19: 헤더 값은 바이트 그대로(latin1·UTF-8 구별), 이름·순서·개수 그대로. 본문은 base64 + 표시들
#[test]
fn z19_view_keeps_header_bytes_order_and_body_flags() {
    let mut resp = body(b"ok-body");
    resp.incomplete = true;
    let d = Detail {
        req_headers: vec![("Host".into(), b"a.test".to_vec()), ("X-L1".into(), b"caf\xE9".to_vec()), ("X-U8".into(), "café".as_bytes().to_vec())],
        resp_headers: vec![("Set-Cookie".into(), b"a=1".to_vec()), ("Set-Cookie".into(), b"b=2".to_vec())],
        req: body(b""),
        resp,
    };
    let v = view(&d);
    let names: Vec<&str> = v.req_headers.iter().map(|h| h.name.as_str()).collect();
    assert_eq!(names, vec!["Host", "X-L1", "X-U8"], "요청 헤더 이름·순서");
    assert_eq!(unb64(&v.req_headers[1].value_b64), b"caf\xE9".to_vec(), "latin1 값 바이트 그대로");
    assert_eq!(unb64(&v.req_headers[2].value_b64), "café".as_bytes().to_vec(), "UTF-8 값 바이트 그대로");
    assert_eq!(v.resp_headers.iter().map(|h| unb64(&h.value_b64)).collect::<Vec<_>>(), vec![b"a=1".to_vec(), b"b=2".to_vec()], "Set-Cookie 두 개 순서");
    assert_eq!((unb64(&v.resp.b64), v.resp.total, v.resp.incomplete, v.resp.cut), (b"ok-body".to_vec(), 7, true, false), "응답 본문·표시");
}

// X10: 가장 큰 기록 한 건(본문 각 1MiB, 요청 머리 100개, 응답 머리 1,000개 × 250B)의 상세 JSON ≤ 4MiB, 본문은 바이트 그대로
#[test]
fn x10_largest_detail_json_is_at_most_4mib_and_exact() {
    let big: Vec<u8> = (0..BODY_KEEP).map(|i| (i.wrapping_mul(31) % 256) as u8).collect();
    let d = Detail {
        req_headers: (0..100).map(|i| (format!("X-Q{i}"), vec![b'q'; 600])).collect(),
        resp_headers: (0..1000).map(|i| (format!("X-R{i}"), vec![b'r'; 250])).collect(),
        req: body(&big),
        resp: body(&big),
    };
    let json = serde_json::to_string(&view(&d)).unwrap_or_default();
    assert_eq!(json.len() > 2 * BODY_KEEP, true, "긍정 전제: 본문 두 개가 실림({}바이트)", json.len());
    assert_eq!(json.len() <= 4 * 1024 * 1024, true, "상세 JSON {}바이트 ≤ 4MiB", json.len());
    let v = view(&d);
    assert_eq!(unb64(&v.resp.b64) == big, true, "응답 본문 바이트 그대로");
}
