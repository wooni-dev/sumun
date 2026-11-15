// [CORE-5d] 기록 보관 상한 — FlowLog 단위 새 동작
// (core5-cases.md V6·V7·V9·V10·U10, 결정 Q6·N3·N4·N16·S1)
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다(실행기의 실패 유형 판정).
use sumun::core::flow::FlowLog;
use sumun::core::retention::{headers_cost, row_cost, Budget};

const MIB: usize = 1024 * 1024;

fn ids(log: &FlowLog) -> Vec<u64> {
    log.since(0).iter().map(|f| f.id).collect()
}

fn sum_rows(log: &FlowLog) -> usize {
    log.since(0).iter().map(row_cost).sum()
}

// Q6·S1: 기본 상한과 비용 셈
#[test]
fn q6_s1_default_budget_and_cost_rules() {
    assert_eq!(Budget::default(), Budget { max_rows: 10_000, max_bytes: 256 * MIB }, "기본 10,000건·256MiB");
    let log = FlowLog::new();
    log.push_with("GET", "http://a.test/x", Some(200), None, Some("127.0.0.1:80"), None);
    let f = log.since(0).remove(0);
    assert_eq!(row_cost(&f), 512 + 3 + "http://a.test/x".len() + "127.0.0.1:80".len(), "줄 = 512 + 글자 칸");
    let h = vec![("Set-Cookie".to_string(), b"a=1".to_vec()), ("X".to_string(), Vec::new())];
    assert_eq!(headers_cost(&h), (10 + 3 + 64) + (1 + 64), "헤더마다 이름 + 값 + 64");
    assert_eq!(log.bytes(), row_cost(&f), "기록이 세는 바이트 = 줄 비용");
}

// V9·U10: 건수 상한 — 상한 아래는 안 지움, 넘으면 id가 작은 것부터, 지운 수를 셈
#[test]
fn v9_u10_row_cap_evicts_smallest_ids_first() {
    let log = FlowLog::with_budget(Budget { max_rows: 100, max_bytes: 1 << 40 });
    for i in 0..99 {
        log.push("GET", &format!("http://a.test/{i}"), Some(200), None);
    }
    assert_eq!((log.len(), log.evicted()), (99, 0), "상한 아래(99건)는 하나도 안 지움");
    log.push("GET", "http://a.test/99", Some(200), None);
    log.push("GET", "http://a.test/100", Some(200), None);
    assert_eq!((log.len(), log.evicted(), ids(&log)[0]), (100, 1, 2), "101번째 → 100건·가장 작은 id 2");
    for i in 0..50 {
        log.push("GET", &format!("http://b.test/{i}"), Some(200), None);
    }
    assert_eq!((log.len(), log.evicted(), ids(&log)[0], *ids(&log).last().unwrap_or(&0)), (100, 51, 52, 151), "id 순 밀어내기");
    assert_eq!(log.bytes(), sum_rows(&log), "남은 줄 비용의 합 = 세는 바이트");
}

// V9·V6·N3: 크기 상한 — 진행 중인 본문도 조각마다 세고, 어느 순간에도 상한을 넘지 않는다
#[test]
fn v9_v6_n3_byte_cap_holds_at_every_body_piece() {
    let log = FlowLog::with_budget(Budget { max_rows: 10_000, max_bytes: 8 * MIB });
    let piece = vec![7u8; 16 * 1024];
    let mut peak = 0;
    for i in 0..20u32 {
        let id = log.start("GET", &format!("http://a.test/{i}"));
        log.set_req_headers(id, vec![("Host".into(), b"a.test".to_vec())]);
        for _ in 0..64 {
            log.add_resp_body(id, &piece);
            peak = peak.max(log.bytes());
        }
        log.end_resp_body(id, true, false);
        if i == 6 {
            assert_eq!(log.evicted(), 0, "본문 1MiB × 7건은 8MiB 안 — 안 지움(U10)");
        }
    }
    assert_eq!(peak <= 8 * MIB, true, "조각마다 잰 최대 {peak} ≤ 8MiB");
    assert_eq!(log.evicted() >= 12, true, "넘친 만큼 지움: {}", log.evicted());
    assert_eq!(ids(&log).last().copied(), Some(20), "가장 최근 줄은 남음");
    assert_eq!(log.detail(20).map(|d| d.resp.total), Some(MIB as u64), "최근 줄 상세 그대로");
}

// V7·N4·S1: 헤더가 무거운 기록은 원문보다 크게(헤더마다 고정 비용) 세져 그만큼 일찍 지워진다
#[test]
fn v7_n4_header_heavy_rows_are_counted_with_fixed_cost() {
    let log = FlowLog::with_budget(Budget { max_rows: 10_000, max_bytes: 16 * MIB });
    let heavy: Vec<(String, Vec<u8>)> = (0..1000).map(|i| (format!("X-{i}"), b"v".to_vec())).collect();
    for i in 0..1000u32 {
        let id = log.start("GET", &format!("http://a.test/{i}"));
        log.set_req_headers(id, Vec::new());
        let mut h = heavy.clone();
        h.push(("X-Mark".into(), format!("v7-{i}").into_bytes()));
        log.set_resp_headers(id, h);
        assert_eq!(log.bytes() <= 16 * MIB, true, "{i}: 세는 바이트 ≤ 16MiB");
    }
    assert_eq!(log.len() < 300, true, "헤더 1,000개 기록은 고정 비용 때문에 16MiB에 300건 미만: {}건", log.len());
    assert_eq!(log.evicted() > 700, true, "그만큼 지움");
    let last = log.detail(1000).map(|d| d.resp_headers.last().cloned());
    assert_eq!(last, Some(Some(("X-Mark".to_string(), b"v7-999".to_vec()))), "긍정 전제: 마지막 기록의 표식 헤더");
}

// N16·V10: 진행 중인 오래된 줄도 id 순으로 지우고, 그 뒤의 갱신·담기는 되살리지 않는다
#[test]
fn n16_v10_open_rows_are_evicted_and_later_updates_do_not_resurrect() {
    let log = FlowLog::with_budget(Budget { max_rows: 10, max_bytes: 1 << 40 });
    let tunnel = log.start("CONNECT", "a.test:443");
    let plain = log.start("GET", "http://a.test/open");
    log.set_req_headers(plain, Vec::new());
    for i in 0..10 {
        log.push("GET", &format!("http://b.test/{i}"), Some(200), None);
    }
    assert_eq!(ids(&log).contains(&tunnel), false, "열린 터널 줄도 id 순으로 지움");
    assert_eq!(ids(&log).contains(&plain), false, "진행 중인 평문 줄도 지움");
    let before = (log.len(), log.bytes(), log.evicted());
    log.set_result(tunnel, Some(200), None);
    log.set_size(tunnel, 5, 5, 5);
    log.add_resp_body(plain, b"late");
    log.end_resp_body(plain, true, false);
    assert_eq!((log.len(), log.bytes(), log.evicted()), before, "나중 갱신이 줄·바이트를 바꾸지 않음");
    assert_eq!((ids(&log).contains(&tunnel), log.detail(plain).is_none()), (false, true), "되살아나지 않음");
    // 긍정 전제: 지워지지 않은 줄의 갱신은 된다
    let keep = *ids(&log).last().unwrap_or(&0);
    log.set_size(keep, 1, 2, 3);
    assert_eq!(log.since(0).iter().find(|f| f.id == keep).map(|f| f.up), Some(Some(1)));
}

// 멈춘 동안은 기록이 늘지 않으니 지우지도 않는다(V9 — 멈춘 동안 가짜 요청 20,000개)
#[test]
fn paused_log_neither_grows_nor_evicts() {
    let log = FlowLog::with_budget(Budget { max_rows: 5, max_bytes: 1 << 40 });
    for i in 0..5 {
        log.push("GET", &format!("http://a.test/{i}"), Some(200), None);
    }
    let bytes = log.bytes();
    log.set_paused(true);
    for i in 0..20_000 {
        log.push("", "", None, Some("bad-request"));
        let _ = i;
    }
    assert_eq!((log.len(), log.evicted(), log.bytes()), (5, 0, bytes), "멈춘 동안 그대로");
    assert_eq!(bytes > 0, true, "긍정 전제: 줄 비용을 셈");
}
