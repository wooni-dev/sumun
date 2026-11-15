// [CORE-5c] 본문 담기 단위 — 새 동작 (core5-cases.md V5 1MiB 경계, V14 chunked, 결정 N6)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use sumun::core::capture::{Body, Chunks, BODY_KEEP};

fn pat(n: usize) -> Vec<u8> {
    (0..n).map(|i| (i.wrapping_mul(31) % 256) as u8).collect()
}

// V5: 앞 1MiB만 보관, 전체 수는 셈, 잘림은 1MiB를 넘을 때만(1MiB 정확히는 잘림 아님), 0x00~0xFF 그대로
#[test]
fn v5_body_keeps_first_mib_counts_total_and_marks_cut_only_above() {
    assert_eq!(BODY_KEEP, 1024 * 1024, "본문 보관 1MiB(Q6)");
    for n in [0usize, 1, 1_048_575, 1_048_576, 1_048_577, 3 * 1024 * 1024] {
        let data = pat(n);
        let mut b = Body::default();
        for piece in data.chunks(7000) {
            b.push(piece);
        }
        let keep = n.min(BODY_KEEP);
        assert_eq!((b.kept.len(), b.total, b.cut), (keep, n as u64, n > BODY_KEEP), "크기 {n}");
        assert_eq!(b.kept == data[..keep], true, "크기 {n}: 보관한 바이트 = 원본 앞부분");
        assert_eq!((b.incomplete, b.unparsed), (false, false), "크기 {n}: 표시 없음");
    }
}

fn decode(input: &[u8], step: usize) -> (Vec<u8>, bool, bool) {
    let mut c = Chunks::new();
    let mut out = Vec::new();
    for piece in input.chunks(step.max(1)) {
        c.feed(piece, &mut |d| out.extend_from_slice(d));
    }
    (out, c.done(), c.bad())
}

// N6: 청크 표시·확장·트레일러를 떼고 데이터만. 몇 바이트씩 들어와도 같다
#[test]
fn n6_chunks_yield_data_only_in_any_piece_size() {
    let input = b"3;ext=1\r\nabc\r\nA\r\n0123456789\r\n0\r\nTrailer: x\r\nOther: y\r\n\r\n";
    for step in [1, 2, 5, 13, input.len()] {
        assert_eq!(decode(input, step), (b"abc0123456789".to_vec(), true, false), "조각 {step}바이트");
    }
    let ext = format!("4;{}\r\nwxyz\r\n0\r\n\r\n", "e".repeat(4000));
    assert_eq!(decode(ext.as_bytes(), 777), (b"wxyz".to_vec(), true, false), "확장 4,000바이트");
    let mut ones = Vec::new();
    for i in 0..10_000u32 {
        ones.extend_from_slice(format!("1\r\n{}\r\n", (b'a' + (i % 26) as u8) as char).as_bytes());
    }
    ones.extend_from_slice(b"0\r\n\r\n");
    let (data, done, bad) = decode(&ones, 4096);
    assert_eq!((data.len(), done, bad), (10_000, true, false), "1바이트 청크 10,000개");
    assert_eq!(&data[..3], b"abc");
}

// V14: 틀린 모양이면 bad, 그 뒤로는 데이터를 내놓지 않는다(긍정 전제: 틀리기 전 데이터는 나옴)
#[test]
fn v14_bad_chunks_are_marked_and_stop_yielding() {
    for (what, input) in [
        ("16진 아님", &b"3\r\nabc\r\nzz\r\nmore\r\n0\r\n\r\n"[..]),
        ("데이터 뒤 CRLF 없음", &b"3\r\nabcXY\r\n0\r\n\r\n"[..]),
        ("크기 17자리", &b"3\r\nabc\r\n10000000000000000\r\n"[..]),
    ] {
        let (data, done, bad) = decode(input, 3);
        assert_eq!((done, bad), (false, true), "{what}: bad");
        assert_eq!(data, b"abc".to_vec(), "{what}: 틀리기 전 데이터만");
    }
    let (data, done, bad) = decode(b"3\r\nabc\r\n", 2);
    assert_eq!((data, done, bad), (b"abc".to_vec(), false, false), "끝나지 않았을 뿐이면 bad 아님");
}
