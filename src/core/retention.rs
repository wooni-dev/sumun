//! [CORE-5d] 기록 보관 상한(Q6): 전체 256MiB·10,000건. 넘으면 id가 가장 작은 줄부터 지운다(N16 — 진행 중이어도).
//! 비용(S1·N4)은 원문 바이트가 아니라 실제 메모리에 가깝게 센다 — 줄마다 고정 512B, 헤더마다 고정 64B를 더한다
//! (헤더 1,000개 기록은 원문 6KB인데 힙 50KB였다 [확인됨: core5-cases.md 2절 mem]). 진행 중인 본문도 조각마다 센다(N3).
//! 셈과 지우기는 FlowLog가 잠금 안에서 한다(flow.rs). 이 모듈은 상한 값과 비용 함수만 둔다.
use super::flow::{Detail, Flow};

pub const ROW_COST: usize = 512;
pub const HEADER_COST: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Budget {
    pub max_rows: usize,
    pub max_bytes: usize,
}

impl Default for Budget {
    fn default() -> Self {
        Self { max_rows: 10_000, max_bytes: 256 * 1024 * 1024 }
    }
}

/// 줄 하나(요약)의 비용: 고정 512B + 글자 칸
pub fn row_cost(f: &Flow) -> usize {
    let opt = |s: &Option<String>| s.as_ref().map_or(0, String::len);
    ROW_COST + f.method.len() + f.url.len() + opt(&f.error) + opt(&f.addr) + opt(&f.blocked)
}

/// 헤더 목록의 비용: 헤더마다 이름 + 값 + 64B
pub fn headers_cost(h: &[(String, Vec<u8>)]) -> usize {
    h.iter().map(|(n, v)| n.len() + v.len() + HEADER_COST).sum()
}

/// 상세(헤더·보관한 본문)의 비용. [CORE-6] 본문은 길이가 아니라 실제로 잡은 용량
pub fn detail_cost(d: &Detail) -> usize {
    headers_cost(&d.req_headers) + headers_cost(&d.resp_headers) + d.req.kept.capacity() + d.resp.kept.capacity()
}
