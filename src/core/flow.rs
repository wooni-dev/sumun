//! [CORE-1] 기록 하나(Flow)와 기록 목록(FlowLog).
//! 상태는 코드만 둔다 — 목적지가 보낸 상태 문구는 임의 글자라 기록하지 않는다(W2-b).
//! 보관 상한은 CORE-5(retention.rs)에서 정한다.
use std::sync::Mutex;

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Flow {
    pub id: u64,
    pub method: String,
    pub url: String,
    pub status: Option<u16>,
    /// 실패 이유 코드(예: "unreachable"). 성공이면 없음
    pub error: Option<String>,
}

#[derive(Default)]
pub struct FlowLog {
    inner: Mutex<(u64, Vec<Flow>)>,
}

impl FlowLog {
    pub fn new() -> Self {
        Self::default()
    }

    /// 기록을 더하고 id(1부터 늘어남)를 돌려준다.
    pub fn push(&self, method: &str, url: &str, status: Option<u16>, error: Option<&str>) -> u64 {
        let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        g.0 += 1;
        let id = g.0;
        g.1.push(Flow { id, method: method.to_string(), url: url.to_string(), status, error: error.map(str::to_string) });
        id
    }

    /// id가 `after`보다 큰 기록.
    pub fn since(&self, after: u64) -> Vec<Flow> {
        let g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        g.1.iter().filter(|f| f.id > after).cloned().collect()
    }
}
