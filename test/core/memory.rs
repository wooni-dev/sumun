// [CORE-6] 본문 버퍼 용량과 셈 — 새 동작 (CORE 보고서 결정 1, core5-cases.md V6·V9·N3·N4·S1)
// 조각 크기가 들쭉날쭉하면 Vec이 2배씩 늘어 1MiB 근처에서 최대 2MiB를 잡았다(scripts/probe/core6-mem r [확인됨]).
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use sumun::core::capture::{Body, BODY_KEEP};
use sumun::core::flow::FlowLog;
use sumun::core::retention::{headers_cost, row_cost, Budget};

// 소켓 읽기처럼 1~16,384바이트로 들쭉날쭉한 조각
fn pieces(total: usize, seed: u32) -> Vec<Vec<u8>> {
    let mut x = seed.wrapping_mul(2_654_435_761).wrapping_add(1);
    let mut out = Vec::new();
    let mut left = total;
    while left > 0 {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        let n = (1 + (x as usize % 16_384)).min(left);
        out.push(vec![(x & 0xff) as u8; n]);
        left -= n;
    }
    out
}

// 어떤 조각 순서에서도 1MiB를 넘게 잡지 않는다(가득 차면 정확히 1MiB)
#[test]
fn body_never_reserves_more_than_1mib() {
    for seed in 1..=20u32 {
        let mut b = Body::default();
        let mut peak = 0;
        for p in pieces(BODY_KEEP + 5000, seed) {
            b.push(&p);
            peak = peak.max(b.kept.capacity());
        }
        assert_eq!(peak <= BODY_KEEP, true, "seed {seed}: 쌓는 동안 최대 용량 {peak} ≤ 1MiB");
        assert_eq!((b.kept.len(), b.kept.capacity()), (BODY_KEEP, BODY_KEEP), "seed {seed}: 가득 차면 용량 = 1MiB");
    }
}

// 끝나면 남는 용량을 줄인다(1MiB보다 작은 본문)
#[test]
fn finish_trims_spare_capacity() {
    for (seed, n) in [(3u32, 600_000usize), (7, 5), (11, 300_001)] {
        let mut b = Body::default();
        for p in pieces(n, seed) {
            b.push(&p);
        }
        b.finish();
        assert_eq!((b.kept.len(), b.kept.capacity()), (n, n), "{n}바이트 본문: 끝난 뒤 용량 = 길이");
    }
}

// 기록이 세는 바이트는 실제 잡은 용량 기준이고, 끝나면 줄어든 용량으로 고쳐진다
#[test]
fn log_counts_capacity_and_updates_after_finish() {
    let log = FlowLog::with_budget(Budget { max_rows: 100, max_bytes: 1 << 40 });
    let id = log.start("GET", "http://a.test/x");
    let h = vec![("Host".to_string(), b"a.test".to_vec())];
    log.set_req_headers(id, h.clone());
    // 16,000바이트 고정 조각 — 용량이 16,000·2^k로 늘어 600,000바이트일 때 1,024,000(남는 용량이 확실히 있음, ≤ 1MiB)
    let piece = vec![9u8; 16_000];
    for _ in 0..37 {
        log.add_resp_body(id, &piece);
    }
    log.add_resp_body(id, &piece[..8_000]);
    // detail()은 복사본(용량 = 길이)이라 진행 중 용량은 셈으로 본다: 16,000·2^k → 1,024,000
    let row = log.since(0).remove(0);
    assert_eq!(log.bytes(), row_cost(&row) + headers_cost(&h) + 1_024_000, "진행 중: 셈 = 줄 + 헤더 + 잡은 용량 1,024,000(길이 600,000이 아님)");
    log.end_resp_body(id, true, false);
    let d = log.detail(id);
    assert_eq!(d.as_ref().map(|d| (d.resp.kept.len(), d.resp.kept.capacity())), Some((600_000, 600_000)), "끝나면 용량 = 길이");
    let row = log.since(0).remove(0);
    assert_eq!(log.bytes(), row_cost(&row) + headers_cost(&h) + 600_000, "끝난 뒤 셈도 줄어든 용량으로");
}
