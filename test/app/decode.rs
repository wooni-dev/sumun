// [APP-2] 압축 풀어 보기(Rust — gzip·deflate·br, 단계마다 1MiB 상한) — 새 동작 (app-cases.md X12, 결정 Z3, 오탐 Y5)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use std::io::Write;

use flate2::write::{DeflateEncoder, GzEncoder, ZlibEncoder};
use flate2::Compression;
use sumun::core::capture::Body;
use sumun::core::decode::{decompress, Outcome, DECODE_LIMIT};
use sumun::core::flow::Detail;
use sumun::core::view::{view, view_decoded};

// Node zlib.brotliCompressSync(Buffer.from('hello-br-mark '.repeat(10)))
const BR_SMALL: &str = "G4sA+MVtbF3H8Q6DIMgIjATjAfC0/azwlAU=";
// Node createBrotliCompress(품질 5, LGWIN 24)에 0바이트 1GiB(1MiB × 1024) — 809바이트
const BR_BOMB_1GIB: &str = "z///fwAkAOKxQHLv//n//w+ABEAcFoDu/T////8BkACIwwLQvf/n//8/ABIAcVgAuvf//P//B0ACIA4LQPf+n////wBIAMRhAeje//P//x8ACYA4LADd+3/+//8DIAEQhwWge//P//9/ACQA4rAAdO//+f//D4AEQBwWgO79P////wGQAIjDAtC9/+f//z8AEgBxWAC69//8//8HQAIgDgtA9/6f////AEgAxGEB6N7/8///HwAJgDgsAN37f/7//wMgARCHBaB7/8///38AJADisAB07//5//8PgARAHBaA7v0/////AZAAiMMC0L3/5///PwASAHFYALr3//z//wdAAiAOC0D3/p////8ASADEYQHo3v/z//8fAAmAOCwA3ft//v//AyABEIcFoHv/z///fwAkAOKwAHTv//n//w+ABEAcFoDu/T////8BkACIwwLQvf/n//8/ABIAcVgAuvf//P//B0ACIA4LQPf+n////wBIAMRhAeje//P//x8ACYA4LADd+3/+//8DIAEQhwWge//P//9/ACQA4rAAdO//+f//D4AEQBwWgO79P////wGQAIjDAtC9/+f//z8AEgBxWAC69//8//8HQAIgDgtA9/6f////AEgAxGEB6N7/8///HwAJgDgsAN37f/7//wMgARCHBaB7/8///38AJADisAB07//5//8PgARAHBaA7v0/////AZAAiMMC0L3/5///PwASAHFYALr3//z//wdAAiAOC0D3/p////8ASADEYQHo3v/z//8fAAmAOCwA3ft//v//AyABEIcFoHv/z///fwAkAOKwAHTv//n//w+ABEAcFoDu/T////8BkACIwwLQvf/n//8/ABIAcVgAuvf//P//B0ACIA4LQPf+n////wBIAMRhAeje//P//x8ACYA4LADd+3/+//8DIAEQhwWge//P//9/ACQA4rAAdO//+f//D4AEQBwWgO79P////wGQAIjDAtC9/+f//z8AEgBxWAC69//8//8HQAIgDgtA9/6f////AEgAxGEB6N7/8///HwAJgDgsAN37f/7//wMgARCHBaB7/z8=";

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

fn gz(b: &[u8]) -> Vec<u8> {
    let mut e = GzEncoder::new(Vec::new(), Compression::fast());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}
fn zl(b: &[u8]) -> Vec<u8> {
    let mut e = ZlibEncoder::new(Vec::new(), Compression::fast());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}
fn raw(b: &[u8]) -> Vec<u8> {
    let mut e = DeflateEncoder::new(Vec::new(), Compression::fast());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}
// 0바이트 n개를 1MiB씩 압축(메모리에 n바이트를 만들지 않는다)
fn zeros_with<W: Write>(mut e: W, n: usize) -> W {
    let z = vec![0u8; 1 << 20];
    for _ in 0..n / (1 << 20) {
        e.write_all(&z).unwrap();
    }
    e
}

fn ce(values: &[&str]) -> Vec<(String, Vec<u8>)> {
    let mut h = vec![("Content-Type".to_string(), b"text/plain".to_vec())];
    for v in values {
        h.push(("Content-Encoding".to_string(), v.as_bytes().to_vec()));
    }
    h
}

fn text(n: usize) -> Vec<u8> {
    (0..n).map(|i| b"abcdefghij klmnop\n"[i % 18]).collect()
}

// 긍정 전제: 작은 gzip·zlib deflate·날 deflate·br이 정확히 풀린다. 이름 변형(x-gzip·대소문자·공백)도
#[test]
fn x12_small_bodies_decode_exactly() {
    let x = b"unzipped-mark-app2 ".repeat(20);
    let d = decompress(&ce(&["gzip"]), &gz(&x));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "gzip");
    let d = decompress(&ce(&["x-gzip"]), &gz(&x));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "x-gzip");
    let d = decompress(&[("content-encoding".to_string(), b" GZip ".to_vec())], &gz(&x));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "이름 소문자·값 대소문자·공백");
    let d = decompress(&ce(&["deflate"]), &zl(&x));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "deflate(zlib)");
    let d = decompress(&ce(&["deflate"]), &raw(&x));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "deflate(날 deflate)");
    let d = decompress(&ce(&["br"]), &unb64(BR_SMALL));
    assert_eq!((d.outcome, d.bytes), (Outcome::Done, b"hello-br-mark ".repeat(10)), "br");
    let mut two = gz(&x);
    two.extend(gz(b"second-member"));
    let mut want = x.clone();
    want.extend(b"second-member");
    let d = decompress(&ce(&["gzip"]), &two);
    assert_eq!((d.outcome, d.bytes == want), (Outcome::Done, true), "gzip 멤버 두 개 이어 붙임");
}

// 여러 단계: 쉼표 목록·여러 줄은 적힌 순서로 씌운 것이라 뒤에서부터 푼다. identity는 건너뛴다
#[test]
fn x12_stacked_encodings_decode_in_reverse_order() {
    let x = text(5000);
    let d = decompress(&ce(&["gzip, gzip"]), &gz(&gz(&x)));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "gzip, gzip");
    let d = decompress(&ce(&["deflate", "gzip"]), &gz(&zl(&x)));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "두 줄: deflate 다음 gzip");
    let d = decompress(&ce(&["identity, gzip"]), &gz(&x));
    assert_eq!((d.outcome, d.bytes == x), (Outcome::Done, true), "identity, gzip");
}

// N5: 폭탄은 결과 1,048,576B에서 멈춘다(gzip·deflate 16MiB, br 1GiB, 겹친 gzip). 딱 1MiB면 끝까지 푼 것
#[test]
fn x12_bombs_stop_at_1mib() {
    let n = 16 << 20;
    let g = zeros_with(GzEncoder::new(Vec::new(), Compression::fast()), n).finish().unwrap();
    let d = decompress(&ce(&["gzip"]), &g);
    assert_eq!((d.outcome, d.bytes.len(), d.bytes.iter().all(|&b| b == 0)), (Outcome::Limit, DECODE_LIMIT, true), "gzip 16MiB 폭탄");
    let z = zeros_with(ZlibEncoder::new(Vec::new(), Compression::fast()), n).finish().unwrap();
    let d = decompress(&ce(&["deflate"]), &z);
    assert_eq!((d.outcome, d.bytes.len()), (Outcome::Limit, DECODE_LIMIT), "deflate 16MiB 폭탄");
    let d = decompress(&ce(&["br"]), &unb64(BR_BOMB_1GIB));
    assert_eq!((d.outcome, d.bytes.len()), (Outcome::Limit, DECODE_LIMIT), "br 1GiB 폭탄");
    let d = decompress(&ce(&["gzip, gzip"]), &gz(&g));
    assert_eq!((d.outcome, d.bytes.len() <= DECODE_LIMIT), (Outcome::Limit, true), "gzip 안의 gzip 폭탄");
    let exact = vec![7u8; DECODE_LIMIT];
    let d = decompress(&ce(&["gzip"]), &gz(&exact));
    assert_eq!((d.outcome, d.bytes == exact), (Outcome::Done, true), "딱 1MiB는 끝까지(limit 아님)");
}

// 잘린 본문은 앞부분 + truncated(잘려서 끝까지 못 품)
#[test]
fn x12_truncated_bodies_return_prefix() {
    let x = text(300_000);
    let g = gz(&x);
    let d = decompress(&ce(&["gzip"]), &g[..g.len() / 2]);
    assert_eq!((d.outcome, !d.bytes.is_empty(), x.starts_with(&d.bytes)), (Outcome::Truncated, true, true), "gzip 절반");
    let d = decompress(&ce(&["gzip"]), &g[..g.len() - 4]);
    assert_eq!((d.outcome, x.starts_with(&d.bytes)), (Outcome::Truncated, true), "gzip 꼬리(길이) 빠짐");
    let z = zl(&x);
    let d = decompress(&ce(&["deflate"]), &z[..z.len() / 2]);
    assert_eq!((d.outcome, !d.bytes.is_empty(), x.starts_with(&d.bytes)), (Outcome::Truncated, true, true), "deflate 절반");
    // [APP-2] 테스트 수정(사용자 허용 2026-11-16): 원래 "br 폭탄 앞 1/8 → Truncated"였다. 앞 101바이트만으로도 1MiB 넘게 풀리므로 Limit가 맞다.
    // 잘림은 작은 br의 절반으로 따로 본다
    let b = unb64(BR_BOMB_1GIB);
    let d = decompress(&ce(&["br"]), &b[..b.len() / 8]);
    assert_eq!((d.outcome, d.bytes.len()), (Outcome::Limit, DECODE_LIMIT), "br 폭탄 앞 1/8도 1MiB 넘게 풀림");
    let s = unb64(BR_SMALL);
    let d = decompress(&ce(&["br"]), &s[..s.len() / 2]);
    assert_eq!((d.outcome, b"hello-br-mark ".repeat(10).starts_with(&d.bytes)), (Outcome::Truncated, true), "작은 br 절반");
}

// 거짓 Content-Encoding(압축이 아닌 본문)·CRC가 틀린 gzip은 error, 결과는 상한 안
#[test]
fn x12_wrong_bodies_are_errors() {
    let d = decompress(&ce(&["gzip"]), b"plain text, not gzip at all");
    assert_eq!(d.outcome, Outcome::Error, "gzip이라 했지만 평문");
    let d = decompress(&ce(&["deflate"]), b"plain text, not deflate at all");
    assert_eq!(d.outcome, Outcome::Error, "deflate라 했지만 평문");
    let mut g = gz(&text(1000));
    let n = g.len();
    g[n - 8] ^= 0xff;
    let d = decompress(&ce(&["gzip"]), &g);
    assert_eq!(d.outcome, Outcome::Error, "CRC 틀림");
    let d = decompress(&ce(&["br"]), &[0xffu8; 64]);
    assert_eq!((d.outcome != Outcome::Done, d.bytes.len() <= DECODE_LIMIT), (true, true), "br이라 했지만 엉뚱한 바이트");
}

// 모르는 방식·zstd(넣지 않음)·4단계를 넘는 겹침은 unsupported, 바이트 0
#[test]
fn x12_unknown_encodings_are_unsupported() {
    let x = text(100);
    for v in ["zstd", "compress", "foo", "gzip, zstd"] {
        let d = decompress(&ce(&[v]), &gz(&x));
        assert_eq!((d.outcome, d.bytes.len()), (Outcome::Unsupported, 0), "{v}");
    }
    let mut b = x.clone();
    for _ in 0..5 {
        b = gz(&b);
    }
    let d = decompress(&ce(&["gzip, gzip, gzip, gzip, gzip"]), &b);
    assert_eq!((d.outcome, d.bytes.len()), (Outcome::Unsupported, 0), "5단계");
}

// Content-Encoding이 없거나 identity뿐이면 none(풀 것 없음)
#[test]
fn x12_no_encoding_is_none() {
    let d = decompress(&ce(&[]), b"plain");
    assert_eq!((d.outcome, d.bytes.len()), (Outcome::None, 0), "헤더 없음");
    let d = decompress(&ce(&["identity"]), b"plain");
    assert_eq!((d.outcome, d.bytes.len()), (Outcome::None, 0), "identity");
}

fn body(bytes: &[u8]) -> Body {
    let mut b = Body::default();
    b.push(bytes);
    b
}

// 창으로: 풀어 달라고 할 때만 req_decoded·resp_decoded가 생긴다. 가장 큰 기록을 풀어도 JSON ≤ 7MiB
#[test]
fn x12_view_decoded_only_when_asked() {
    let x = text(4000);
    let d = Detail { req_headers: ce(&[]), resp_headers: ce(&["gzip"]), req: body(b"q"), resp: body(&gz(&x)) };
    let v = view_decoded(&d);
    let r = v.resp_decoded.clone().unwrap_or_default();
    assert_eq!((r.outcome, unb64(&r.b64) == x, r.total), ("done", true, x.len() as u64), "응답을 풀어 보냄");
    assert_eq!(v.req_decoded.map(|q| q.outcome), Some("none"), "요청은 풀 것 없음");
    let plain = serde_json::to_string(&view(&d)).unwrap_or_default();
    assert_eq!((plain.contains("resp_decoded"), plain.contains("\"resp\"")), (false, true), "보통 상세에는 칸 없음");

    let bomb = zeros_with(GzEncoder::new(Vec::new(), Compression::fast()), 16 << 20).finish().unwrap();
    let big = Detail {
        req_headers: (0..100).map(|i| (format!("X-Q{i}"), vec![b'q'; 600])).chain(ce(&["gzip"])).collect(),
        resp_headers: (0..1000).map(|i| (format!("X-R{i}"), vec![b'r'; 250])).chain(ce(&["gzip"])).collect(),
        req: body(&bomb),
        resp: body(&bomb),
    };
    let json = serde_json::to_string(&view_decoded(&big)).unwrap_or_default();
    assert_eq!(json.contains("\"limit\""), true, "긍정 전제: 폭탄을 풀다 멈춤");
    assert_eq!(json.len() <= 7 * 1024 * 1024, true, "풀어 보낸 상세 JSON {}바이트 ≤ 7MiB", json.len());
}
