//! [CORE-1·CORE-3] 기록 하나(Flow)와 기록 목록(FlowLog).
//! 상태는 코드만 둔다 — 목적지가 보낸 상태 문구는 임의 글자라 기록하지 않는다(W2-b).
//! [CORE-4] 실제로 연결한 주소(addr)와 리바인딩으로 막힌 주소(blocked)를 함께 둔다(C10·L11).
//! [CORE-3] 기록은 나중에 바뀔 수 있다(CONNECT: 시작 때 한 줄 → 결과 → 끝날 때 크기·시간, 결정 K6).
//! 바뀔 때마다 rev가 새 번호를 받는다. 창은 changed_since(마지막으로 본 rev)로 새 줄과 바뀐 줄을 함께 받는다.
//! 보관 상한은 CORE-5(retention.rs)에서 정한다.
use std::sync::Mutex;

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Flow {
    pub id: u64,
    /// 이 기록이 마지막으로 바뀐 번호(목록 전체에서 늘어남)
    pub rev: u64,
    pub method: String,
    pub url: String,
    pub status: Option<u16>,
    /// 실패 이유 코드(예: "unreachable"). 성공이면 없음
    pub error: Option<String>,
    /// 터널: 200 뒤에 클라이언트 → 목적지로 간 바이트(K4)
    pub up: Option<u64>,
    /// 터널: 200 뒤에 목적지 → 클라이언트로 간 바이트(K4)
    pub down: Option<u64>,
    /// 터널: 시작부터 끝까지 걸린 시간(밀리초)
    pub ms: Option<u64>,
    /// [CORE-4] 실제로 연결한 목적지 `IP:포트`(IPv6는 괄호)
    pub addr: Option<String>,
    /// [CORE-4] 리바인딩으로 막을 때 문제가 된 내부 주소(L11)
    pub blocked: Option<String>,
    /// [CORE-4b] 허용 목록 덕분에 통과했는가(M14)
    pub allowed: bool,
}

#[derive(Default)]
struct Inner {
    last_id: u64,
    last_rev: u64,
    flows: Vec<Flow>,
}

#[derive(Default)]
pub struct FlowLog {
    inner: Mutex<Inner>,
}

impl FlowLog {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 기록을 더하고 id(1부터 늘어남)를 돌려준다.
    pub fn push(&self, method: &str, url: &str, status: Option<u16>, error: Option<&str>) -> u64 {
        self.push_with(method, url, status, error, None, None)
    }

    /// [CORE-4] 연결 주소·막힌 주소까지 한 번에 기록한다(평문 요청은 끝날 때 한 줄).
    pub fn push_with(&self, method: &str, url: &str, status: Option<u16>, error: Option<&str>, addr: Option<&str>, blocked: Option<&str>) -> u64 {
        let mut g = self.lock();
        g.last_id += 1;
        g.last_rev += 1;
        let (id, rev) = (g.last_id, g.last_rev);
        g.flows.push(Flow {
            id,
            rev,
            method: method.to_string(),
            url: url.to_string(),
            status,
            error: error.map(str::to_string),
            up: None,
            down: None,
            ms: None,
            addr: addr.map(str::to_string),
            blocked: blocked.map(str::to_string),
            allowed: false,
        });
        id
    }

    /// 결과를 모르는 채로 줄을 먼저 만든다(CONNECT 시작 때, T6).
    pub fn start(&self, method: &str, url: &str) -> u64 {
        self.push(method, url, None, None)
    }

    fn update(&self, id: u64, f: impl FnOnce(&mut Flow)) {
        let mut g = self.lock();
        let rev = g.last_rev + 1;
        if let Some(flow) = g.flows.iter_mut().rev().find(|x| x.id == id) {
            f(flow);
            flow.rev = rev;
            g.last_rev = rev;
        }
    }

    pub fn set_result(&self, id: u64, status: Option<u16>, error: Option<&str>) {
        self.update(id, |f| {
            f.status = status;
            f.error = error.map(str::to_string);
        });
    }

    /// [CORE-4] CONNECT: 실제로 붙은 목적지 주소
    pub fn set_addr(&self, id: u64, addr: &str) {
        self.update(id, |f| f.addr = Some(addr.to_string()));
    }

    /// [CORE-4] CONNECT: 리바인딩으로 막을 때 문제가 된 내부 주소(L11)
    pub fn set_blocked(&self, id: u64, ip: &str) {
        self.update(id, |f| f.blocked = Some(ip.to_string()));
    }

    /// [CORE-4b] 허용 목록 덕분에 통과한 줄로 표시한다(M14).
    pub fn set_allowed(&self, id: u64) {
        self.update(id, |f| f.allowed = true);
    }

    pub fn set_size(&self, id: u64, up: u64, down: u64, ms: u64) {
        self.update(id, |f| {
            f.up = Some(up);
            f.down = Some(down);
            f.ms = Some(ms);
        });
    }

    /// rev가 `rev`보다 큰 기록(새로 생긴 것과 바뀐 것), rev 순.
    pub fn changed_since(&self, rev: u64) -> Vec<Flow> {
        let g = self.lock();
        let mut out: Vec<Flow> = g.flows.iter().filter(|f| f.rev > rev).cloned().collect();
        out.sort_by_key(|f| f.rev);
        out
    }

    /// id가 `after`보다 큰 기록.
    pub fn since(&self, after: u64) -> Vec<Flow> {
        let g = self.lock();
        g.flows.iter().filter(|f| f.id > after).cloned().collect()
    }
}
