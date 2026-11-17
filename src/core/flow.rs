//! [CORE-1·CORE-3] 기록 하나(Flow)와 기록 목록(FlowLog).
//! 상태는 코드만 둔다 — 목적지가 보낸 상태 문구는 임의 글자라 기록하지 않는다(W2-b).
//! [CORE-4] 실제로 연결한 주소(addr)와 리바인딩으로 막힌 주소(blocked)를 함께 둔다(C10·L11).
//! [CORE-3] 기록은 나중에 바뀔 수 있다(CONNECT: 시작 때 한 줄 → 결과 → 끝날 때 크기·시간, 결정 K6).
//! 바뀔 때마다 rev가 새 번호를 받는다. 창은 changed_since(마지막으로 본 rev)로 새 줄과 바뀐 줄을 함께 받는다.
//! [CORE-5] 기록 멈춤(Q4 (나)): 멈춘 동안 새 줄을 만들지 않는다(id 0을 돌려줌 — id는 1부터라 0의 갱신은 어느 줄에도 닿지 않음).
//! 이미 있는 줄의 갱신은 멈춘 동안에도 한다 — 멈추기 전에 시작한 요청은 끝까지 기록(N1 (가) 시작 시점 기준). 지우지 않는다.
//! [CORE-5d] 보관 상한(retention.rs): 줄을 더하거나 헤더·본문이 늘 때마다 비용을 세고, 넘으면 id가 작은 줄부터 상세와 함께 지운다.
//! 지운 줄의 나중 갱신·담기는 아무 줄에도 닿지 않는다(V10). 멈춘 동안은 늘지 않으니 지우지도 않는다.
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

use serde::Serialize;

use super::capture::Body;
use super::filter::Filter;
use super::retention::{self, Budget};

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
    /// [CORE-5b] 프록시가 직접 보낸 응답 코드(거절·실패 — N10). 목적지 응답 코드(status)와 구별
    pub local: Option<u16>,
    /// [CORE-5c] 평문 요청·응답 본문의 전체 바이트 수(chunked는 푼 데이터)와 잘림 — 목록에는 크기만(N12)
    pub req_size: Option<u64>,
    pub resp_size: Option<u64>,
    pub req_cut: bool,
    pub resp_cut: bool,
}

/// [CORE-5c] 기록 한 줄의 헤더·본문. 목록(flows_since)에는 싣지 않고 Rust API `detail`로만 준다(N12 — 창 명령은 APP).
/// 요청 헤더는 클라이언트가 보낸 그대로(N17 — Proxy-Authorization 포함, 메모리에만), 응답 헤더는 목적지가 보낸 그대로.
/// Debug를 구현하지 않는다(C30).
#[derive(Clone, Default)]
pub struct Detail {
    pub req_headers: Vec<(String, Vec<u8>)>,
    pub resp_headers: Vec<(String, Vec<u8>)>,
    pub req: Body,
    pub resp: Body,
}

/// [CORE-5b] 창이 한 번에 받는 최대 줄 수·대략의 바이트(N15)
pub const WINDOW_ROWS: usize = 500;
pub const WINDOW_BYTES: usize = 4 * 1024 * 1024;

// 창으로 보낼 때의 대략 크기(JSON 키·숫자 몫 256바이트 + 글자 칸)
fn approx_size(f: &Flow) -> usize {
    let opt = |s: &Option<String>| s.as_ref().map_or(0, String::len);
    256 + f.method.len() + f.url.len() + opt(&f.error) + opt(&f.addr) + opt(&f.blocked)
}

#[derive(Default)]
struct Inner {
    last_id: u64,
    last_rev: u64,
    flows: VecDeque<Flow>,
    /// [CORE-5d] 지금 보관한 것의 비용 합(retention.rs)과 지운 줄 수(N14)
    bytes: usize,
    evicted: u64,
    budget: Budget,
    /// [CORE-5c] id → 헤더·본문. 목적지에 연결한 평문 요청만(R2)
    details: HashMap<u64, Detail>,
    /// [CORE-5] 기록 멈춤. 재시작하면 늘 기록 중(N7 (가))
    paused: bool,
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

    /// 기록을 더하고 id(1부터 늘어남)를 돌려준다. 멈춘 동안은 더하지 않고 0.
    pub fn push(&self, method: &str, url: &str, status: Option<u16>, error: Option<&str>) -> u64 {
        self.push_with(method, url, status, error, None, None)
    }

    /// [CORE-4] 연결 주소·막힌 주소까지 한 번에 기록한다(평문 요청은 끝날 때 한 줄).
    pub fn push_with(&self, method: &str, url: &str, status: Option<u16>, error: Option<&str>, addr: Option<&str>, blocked: Option<&str>) -> u64 {
        let mut g = self.lock();
        if g.paused {
            return 0;
        }
        g.last_id += 1;
        g.last_rev += 1;
        let (id, rev) = (g.last_id, g.last_rev);
        g.flows.push_back(Flow {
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
            local: None,
            req_size: None,
            resp_size: None,
            req_cut: false,
            resp_cut: false,
        });
        let cost = g.flows.back().map_or(0, retention::row_cost);
        g.bytes += cost;
        Self::trim(&mut g);
        id
    }

    // [CORE-5d] 상한을 넘는 동안 id가 가장 작은 줄부터 상세와 함께 지운다(N16)
    fn trim(g: &mut Inner) {
        while g.flows.len() > g.budget.max_rows || (g.bytes > g.budget.max_bytes && !g.flows.is_empty()) {
            let Some(f) = g.flows.pop_front() else { break };
            let mut cost = retention::row_cost(&f);
            if let Some(d) = g.details.remove(&f.id) {
                cost += retention::detail_cost(&d);
            }
            g.bytes = g.bytes.saturating_sub(cost);
            g.evicted += 1;
        }
    }

    /// 결과를 모르는 채로 줄을 먼저 만든다(CONNECT 시작 때, T6).
    pub fn start(&self, method: &str, url: &str) -> u64 {
        self.push(method, url, None, None)
    }

    fn update(&self, id: u64, f: impl FnOnce(&mut Flow)) {
        let mut g = self.lock();
        Self::touch(&mut g, id, f);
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

    /// [CORE-5] 기록 멈춤·재개. 원하는 상태를 받는다(N8 (가) — 두 번 보내도 결과가 같음).
    pub fn set_paused(&self, paused: bool) {
        self.lock().paused = paused;
    }

    /// [CORE-5] 기록 멈춤 상태
    pub fn paused(&self) -> bool {
        self.lock().paused
    }

    /// [CORE-5b] 프록시가 직접 보낸 응답 코드(N10·P3 — 400·403·408·417·431·502·503·504·508)
    pub fn set_local(&self, id: u64, code: u16) {
        self.update(id, |f| f.local = Some(code));
    }

    /// [CORE-5b] 필터에 걸리고 rev가 `after_rev`보다 큰 줄을 rev 순으로 최대 `max_rows`개, 대략 `max_bytes`까지(적어도 1줄).
    /// 잠금 안에서는 참조만 모아 자른 뒤 그만큼만 복사한다(V12 — 기록이 많아도 잠금 시간이 한 쪽만큼).
    /// 이어 받기: 다음 호출의 `after_rev` = 받은 줄의 가장 큰 rev(V17 — 중복·누락 없음).
    pub fn query(&self, filter: &Filter, after_rev: u64, max_rows: usize, max_bytes: usize) -> Vec<Flow> {
        let g = self.lock();
        let mut refs: Vec<&Flow> = g.flows.iter().filter(|f| f.rev > after_rev && filter.matches(f)).collect();
        refs.sort_by_key(|f| f.rev);
        let mut out = Vec::new();
        let mut bytes = 0usize;
        for f in refs {
            if out.len() >= max_rows {
                break;
            }
            let size = approx_size(f);
            if !out.is_empty() && bytes.saturating_add(size) > max_bytes {
                break;
            }
            bytes = bytes.saturating_add(size);
            out.push(f.clone());
        }
        out
    }

    /// [CORE-5c] 목적지에 연결한 평문 요청의 헤더(받은 그대로). 이때 상세가 생긴다 — 그 전에 거절된 요청은 상세가 없다(R2).
    /// 멈춘 동안(id 0)이나 없는 줄이면 아무것도 하지 않는다.
    pub fn set_req_headers(&self, id: u64, h: Vec<(String, Vec<u8>)>) {
        let mut g = self.lock();
        if !g.flows.iter().rev().any(|f| f.id == id) {
            return;
        }
        let add = retention::headers_cost(&h);
        let d = g.details.entry(id).or_default();
        let old = retention::headers_cost(&d.req_headers);
        d.req_headers = h;
        g.bytes = g.bytes.saturating_sub(old) + add;
        Self::trim(&mut g);
    }

    /// [CORE-5c] 목적지가 보낸 최종 응답 헤더(1xx 제외)
    pub fn set_resp_headers(&self, id: u64, h: Vec<(String, Vec<u8>)>) {
        let mut g = self.lock();
        let add = retention::headers_cost(&h);
        let Some(d) = g.details.get_mut(&id) else { return };
        let old = retention::headers_cost(&d.resp_headers);
        d.resp_headers = h;
        g.bytes = g.bytes.saturating_sub(old) + add;
        Self::trim(&mut g);
    }

    /// [CORE-5c] 넘긴 요청 몸 조각(chunked는 푼 데이터). 앞 1MiB만 보관, 전체 수는 셈. 목록 요약은 끝날 때(rev를 조각마다 올리지 않음)
    pub fn add_req_body(&self, id: u64, b: &[u8]) {
        let mut g = self.lock();
        let Some(d) = g.details.get_mut(&id) else { return };
        // [CORE-6] 셈은 실제로 잡은 용량
        let before = d.req.kept.capacity();
        d.req.push(b);
        let grew = d.req.kept.capacity().saturating_sub(before);
        g.bytes += grew;
        Self::trim(&mut g);
    }

    /// [CORE-5c] 넘긴 응답 몸 조각(chunked는 푼 데이터). 열린 동안에도 상세에 쌓인다(SSE)
    pub fn add_resp_body(&self, id: u64, b: &[u8]) {
        let mut g = self.lock();
        let Some(d) = g.details.get_mut(&id) else { return };
        let before = d.resp.kept.capacity();
        d.resp.push(b);
        let grew = d.resp.kept.capacity().saturating_sub(before);
        g.bytes += grew;
        Self::trim(&mut g);
    }

    /// [CORE-5c] 요청 몸 끝. complete = 경계까지 다 넘김. 목록 요약(크기·잘림)을 채운다
    pub fn end_req_body(&self, id: u64, complete: bool) {
        let mut g = self.lock();
        let Some(d) = g.details.get_mut(&id) else { return };
        d.req.incomplete = !complete;
        // [CORE-6] 남는 용량을 줄이고 그만큼 셈에서 뺀다
        let before = d.req.kept.capacity();
        d.req.finish();
        let freed = before.saturating_sub(d.req.kept.capacity());
        let (size, cut) = (d.req.total, d.req.cut);
        g.bytes = g.bytes.saturating_sub(freed);
        Self::touch(&mut g, id, |f| {
            f.req_size = Some(size);
            f.req_cut = cut;
        });
    }

    /// [CORE-5c] 응답 몸 끝. unparsed = chunked 모양이 틀려 더 풀지 못함
    pub fn end_resp_body(&self, id: u64, complete: bool, unparsed: bool) {
        let mut g = self.lock();
        let Some(d) = g.details.get_mut(&id) else { return };
        d.resp.incomplete = !complete;
        d.resp.unparsed = unparsed;
        let before = d.resp.kept.capacity();
        d.resp.finish();
        let freed = before.saturating_sub(d.resp.kept.capacity());
        let (size, cut) = (d.resp.total, d.resp.cut);
        g.bytes = g.bytes.saturating_sub(freed);
        Self::touch(&mut g, id, |f| {
            f.resp_size = Some(size);
            f.resp_cut = cut;
        });
    }

    /// [CORE-5c] 헤더·본문(복사본). 상세가 없으면 None
    pub fn detail(&self, id: u64) -> Option<Detail> {
        self.lock().details.get(&id).cloned()
    }

    // 잠금을 쥔 채 줄 하나를 바꾸고 rev를 올린다
    // [CORE-5d] 글자 칸이 바뀌면 비용도 다시 센다
    fn touch(g: &mut Inner, id: u64, f: impl FnOnce(&mut Flow)) {
        let rev = g.last_rev + 1;
        let Some(flow) = g.flows.iter_mut().rev().find(|x| x.id == id) else { return };
        let before = retention::row_cost(flow);
        f(flow);
        flow.rev = rev;
        let after = retention::row_cost(flow);
        g.last_rev = rev;
        g.bytes = g.bytes.saturating_sub(before) + after;
        Self::trim(g);
    }

    /// [CORE-5d] 상한을 정해 만든다(테스트는 작은 상한으로). `new`는 기본 10,000건·256MiB
    pub fn with_budget(b: Budget) -> Self {
        let log = Self::default();
        log.lock().budget = b;
        log
    }

    /// [CORE-5d] 기록이 세는 바이트(retention.rs의 비용 합). 늘 상한 이하
    pub fn bytes(&self) -> usize {
        self.lock().bytes
    }

    /// [CORE-5d] 지금까지 상한 때문에 지운 줄 수(N14)
    /// [WID-2] 켠 뒤 기록한 총수(트레이 건수, 결정 WJ5 (나)). id는 1부터 늘어나므로 마지막 id와 같다 —
    /// 멈춘 동안은 더하지 않고, 보관 상한으로 지워도 줄지 않으며, CONNECT는 시작 때 한 번만 센다.
    pub fn recorded(&self) -> u64 {
        self.lock().last_id
    }

    pub fn evicted(&self) -> u64 {
        self.lock().evicted
    }

    /// [CORE-5d] 지금 보관한 줄 수
    pub fn len(&self) -> usize {
        self.lock().flows.len()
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
