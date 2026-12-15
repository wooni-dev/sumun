//! [NET-4b] 앱 쪽 수집기 보관 층(docs/ai/net4b-cases.md, 결정 D-B1~D-B7).
//! 실행 스레드(net_client_win::spawn)가 `Sink`로 넘긴 상태·이벤트·셈을 앱이 보관한다. OS를 부르지 않는다.
//! - 창에 내보내는 글자(`status`)는 고정 문구와 숫자만(D-A4·B10) — 서버가 보낸 글자·오류 번호는 넣지 않는다
//! - 놓친 수(lost)는 수집기 세션 누적값이라 연결마다 **마지막 값**을 쓰고, 다시 붙으면 앞 연결 값에 이어 더한다(D-B5·B20)
//! - 기록 멈춤 중에는 Kernel-Network 이벤트를 표에 넣지 않는다(새 줄·크기). 프로세스·DNS 기억과 상태·셈은 계속(D-B3 변형·B21·B22)
//! - 경로 글자 1024자 상한(앞을 자르고 "…" — 프로그램 이름이 끝에 남게, D-B4·B18)
//! - 잠금 독은 넘긴다(B16) — 실행 스레드의 패닉이 창 명령을 멈추지 않게
//! - [NET-6b] 창에 보내는 줄의 "프록시 중계" 표시는 줄 PID = 이 프로세스(앱)의 PID일 때만(D-V2 — 이름·경로는 보지 않음, V21).
//!   프로그램 합계는 줄과 같은 rev로 함께 보낸다(D-V7·V12)
//! - [NET-7] 이벤트를 받은 PC 시계로 표에 넣어 새 줄의 시작 시각을 적는다(D-W1 (가)), 창에는 `started` 숫자 칸
use std::sync::{Arc, Mutex, MutexGuard};

use crate::core::net_client::NetState;
use crate::core::net_client_win::Sink;
use crate::core::netconn::{ConnRow, Limits, ProgSummary, Proto, RawEvent, Table};

/// 첫 판정 결과 전 문구(D-B1·B15)
pub const START_TEXT: &str = "수집기 확인 중";
/// 경로 글자 수 상한(D-B4)
pub const MAX_PATH_CHARS: usize = 1024;

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";

struct Inner {
    state: Option<NetState>,
    table: Table,
    // 앞 연결들의 놓친 수 합과 지금 연결의 마지막 누적값(D-B5)
    lost_base: u64,
    lost_cur: u64,
    dropped: u64,
    // [NET-6] 수집기가 알린 계정 모름 수(마지막 값 — D-V6)
    unowned: u64,
}

/// 복제해 나눠 쓰는 손잡이(앱 상태·실행 스레드)
#[derive(Clone)]
pub struct NetLink {
    inner: Arc<Mutex<Inner>>,
    paused: Arc<dyn Fn() -> bool + Send + Sync>,
    // [NET-6b] 앱 자신의 PID(중계 표시 — D-V2)
    own_pid: u32,
}

impl NetLink {
    /// `paused` = 기록 멈춤인가(앱의 FlowLog와 같은 깃발)
    pub fn new(paused: impl Fn() -> bool + Send + Sync + 'static) -> NetLink {
        let inner = Inner { state: None, table: Table::new(Limits::default()), lost_base: 0, lost_cur: 0, dropped: 0, unowned: 0 };
        NetLink { inner: Arc::new(Mutex::new(inner)), paused: Arc::new(paused), own_pid: std::process::id() }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 창에 보일 글자: `<문구> · 연결 n · 놓친 n · 버린 n`(고정 글자·숫자만, 256바이트 이하)
    pub fn status(&self) -> String {
        let g = self.lock();
        let head = g.state.map(NetState::text).unwrap_or(START_TEXT);
        let lost = g.lost_base.saturating_add(g.lost_cur);
        format!("{head} · 연결 {} · 놓친 {lost} · 버린 {}", g.table.len(), g.dropped)
    }

    pub fn state(&self) -> Option<NetState> {
        self.lock().state
    }

    pub fn conn_count(&self) -> usize {
        self.lock().table.len()
    }

    /// 보관한 줄(오래된 것부터) — 창 명령에는 쓰지 않는다(D-B2, 줄 내용은 NET-6)
    pub fn conns(&self) -> Vec<ConnRow> {
        self.lock().table.conns()
    }

    pub fn lost(&self) -> u64 {
        let g = self.lock();
        g.lost_base.saturating_add(g.lost_cur)
    }

    pub fn dropped(&self) -> u64 {
        self.lock().dropped
    }
}

/// [NET-6] 한 번에 보내는 줄 수·대략 바이트 상한(D-V1)
pub const PAGE_ROWS: usize = 500;
pub const PAGE_BYTES: usize = 4 * 1024 * 1024;

/// [NET-6] 창 명령 conns_since의 인자 — 정해진 칸 하나(after)만, 모르는 칸은 거부(V3·N35)
#[derive(serde::Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct ConnQuery {
    pub after: u64,
}

/// [NET-6] 창에 보내는 줄 하나(D-V3). sent·recv는 10진 글자 — 2^53을 넘어도 창에서 반올림되지 않게(V24)
#[derive(serde::Serialize, Debug, Clone)]
pub struct ConnView {
    pub id: u64,
    pub rev: u64,
    pub pid: u32,
    pub prog: String,
    pub path: String,
    pub proto: &'static str,
    pub peer: String,
    pub sent: String,
    pub recv: String,
    /// [NET-6b] 줄 PID가 앱 자신의 PID(프록시가 바깥으로 맺은 연결 — D-V2)
    pub relay: bool,
    /// [NET-7] 줄을 처음 만든 시각(유닉스 밀리초, 모르면 0 — D-W2). 2^53보다 작아 숫자 그대로 보낸다
    pub started: u64,
    /// [NET-12] 목록 이름 줄(경로 모름 — D-P3)
    pub listed: bool,
    /// [NET-15] 끝난 시각(유닉스 밀리초, 살아 있으면 0 — D-H2)
    pub ended: u64,
}

/// [NET-6b] 창에 보내는 프로그램 합계 하나(D-V7). conns·sent·recv는 10진 글자(V24와 같은 이유)
#[derive(serde::Serialize, Debug, Clone)]
pub struct ProgView {
    pub rev: u64,
    pub prog: String,
    pub path: String,
    pub conns: String,
    pub sent: String,
    pub recv: String,
    /// [NET-12] 목록 이름 합계(D-P3)
    pub listed: bool,
}

/// [NET-6] 창에 보내는 한 번 몫. 머리는 고정 문구, 지운 줄·놓친·버린·계정 모름은 숫자 칸(D-V5·D-V6 — 글자 해석 충돌 없음, V10)
#[derive(serde::Serialize, Debug, Clone, Default)]
pub struct ConnPage {
    pub head: &'static str,
    pub rows: Vec<ConnView>,
    pub evicted: u64,
    pub lost: u64,
    pub dropped: u64,
    pub unowned: u64,
    pub paused: bool,
    pub progs: Vec<ProgView>,
}

fn view(r: &ConnRow, own_pid: u32) -> ConnView {
    ConnView {
        id: r.id,
        rev: r.rev,
        pid: r.pid,
        prog: r.prog.clone(),
        path: r.path.clone(),
        proto: match r.proto {
            Proto::Tcp => "TCP",
            Proto::Udp => "UDP",
        },
        peer: r.peer(),
        sent: r.sent.to_string(),
        recv: r.recv.to_string(),
        relay: r.pid == own_pid,
        started: r.started,
        listed: r.listed,
        ended: r.ended,
    }
}

fn prog_view(rev: u64, p: &ProgSummary) -> ProgView {
    ProgView { rev, prog: p.prog.clone(), path: p.path.clone(), conns: p.conns.to_string(), sent: p.sent.to_string(), recv: p.recv.to_string(), listed: p.listed }
}

fn json_len<T: serde::Serialize>(v: &T) -> usize {
    serde_json::to_string(v).map(|s| s.len() + 1).unwrap_or(usize::MAX)
}

impl NetLink {
    /// [NET-6] rev가 after보다 큰 줄을 rev 차례로 — 한 번에 PAGE_ROWS줄·대략 PAGE_BYTES(JSON) 이하(D-V1·V5).
    /// 창은 받은 줄의 가장 큰 rev로 이어 받는다.
    /// [NET-6b] 프로그램 합계는 rev가 (after, 이번 몫 마지막 줄의 rev] 안인 것을 줄과 섞어 차례대로 넣는다 — 바이트 상한도 함께 센다.
    /// 합계의 rev는 늘 표에 남은 줄의 가장 큰 rev 이하라, 끝까지 이어 받으면 바뀐 합계를 모두 받는다(V12)
    pub fn page(&self, after: u64) -> ConnPage {
        // [NET-13] 멈춤이 풀렸으면 미룬 채우기를 먼저 반영(D-Q3). 깃발은 잠금 밖에서 읽는다(잠금 차례 꼬임 0)
        let hold = (self.paused)();
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let mut g = self.lock();
        g.table.set_hold(hold);
        // [NET-15] UDP 조용함 훑기(D-H1 ④ — 끝날 줄이 없으면 훑지 않음, D-H7)
        g.table.tick(now);
        let own = self.own_pid;
        let cand = g.table.programs_between(after, u64::MAX);
        let mut ci = 0usize;
        // 머리·숫자 칸 몫을 먼저 빼 둔다
        let mut bytes = 512usize;
        let mut views = Vec::new();
        let mut progs = Vec::new();
        g.table.changed_since(after, |r| {
            if views.len() >= PAGE_ROWS {
                return false;
            }
            let v = view(r, own);
            let mut n = json_len(&v);
            // 이 줄의 rev 이하인 합계를 함께
            let mut add = Vec::new();
            let mut j = ci;
            while j < cand.len() && cand[j].0 <= r.rev {
                let pv = prog_view(cand[j].0, &cand[j].1);
                n = n.saturating_add(json_len(&pv));
                add.push(pv);
                j += 1;
            }
            // 한 줄(과 그 합계)만으로 넘으면 그것은 보낸다(빈 몫으로 이어 받기가 멈추지 않게)
            if !views.is_empty() && bytes.saturating_add(n) > PAGE_BYTES {
                return false;
            }
            bytes = bytes.saturating_add(n);
            views.push(v);
            progs.extend(add);
            ci = j;
            true
        });
        ConnPage {
            head: g.state.map(NetState::text).unwrap_or(START_TEXT),
            rows: views,
            evicted: g.table.evicted(),
            lost: g.lost_base.saturating_add(g.lost_cur),
            dropped: g.dropped.saturating_add(g.table.dropped()),
            unowned: g.unowned,
            paused: (self.paused)(),
            progs,
        }
    }
}

// 1024자를 넘는 글자는 앞을 잘라 "…" + 끝 1023자(프로그램 이름·확장자가 끝에 남게)
fn cap_chars(p: &str) -> Option<String> {
    let n = p.chars().count();
    if n > MAX_PATH_CHARS {
        let tail: String = p.chars().skip(n - (MAX_PATH_CHARS - 1)).collect();
        return Some(format!("…{tail}"));
    }
    None
}

fn cap_path(e: &mut RawEvent) {
    if let Some(p) = e.data.get_mut("ImageName") {
        if let Some(c) = cap_chars(p) {
            *p = c;
        }
    }
}

impl Sink for NetLink {
    fn state(&self, s: NetState) {
        let mut g = self.lock();
        // 연결이 끝나면(연결됨이 아닌 상태) 그 연결의 마지막 누적값을 합에 넣는다
        if s != NetState::Connected {
            g.lost_base = g.lost_base.saturating_add(g.lost_cur);
            g.lost_cur = 0;
        }
        g.state = Some(s);
    }

    fn event(&self, mut e: RawEvent) {
        if e.provider == KN && (self.paused)() {
            return;
        }
        if e.provider == KP {
            cap_path(&mut e);
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        // [NET-13] 멈춤 중에는 DNS 답으로 기존 줄을 채우지 않음(D-P8 (가)·D-Q3). 깃발은 잠금 밖에서 읽는다
        let hold = (self.paused)();
        let mut g = self.lock();
        g.table.set_hold(hold);
        g.table.push_at(&e, now);
    }

    fn status(&self, lost: u64, unowned: u64) {
        let mut g = self.lock();
        g.lost_cur = lost;
        g.unowned = unowned;
    }

    fn dropped(&self, n: u64) {
        self.lock().dropped = n;
    }

    /// [NET-12] 목록 이름(P13 — 경로와 같은 1024자 상한). 멈춤 중에도 기억에는 넣는다 — 기존 줄은 바뀌지 않고(D-P6 (나))
    /// 멈춤 중에는 새 줄이 생기지 않아 화면이 그대로다(D-P8 (가))
    fn proc_name(&self, pid: u32, name: String) {
        let name = cap_chars(&name).unwrap_or(name);
        self.lock().table.proc_name(pid, &name);
    }
}
