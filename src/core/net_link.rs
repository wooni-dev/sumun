//! [NET-4b] 앱 쪽 수집기 보관 층(docs/ai/net4b-cases.md, 결정 D-B1~D-B7).
//! 실행 스레드(net_client_win::spawn)가 `Sink`로 넘긴 상태·이벤트·셈을 앱이 보관한다. OS를 부르지 않는다.
//! - 창에 내보내는 글자(`status`)는 고정 문구와 숫자만(D-A4·B10) — 서버가 보낸 글자·오류 번호는 넣지 않는다
//! - 놓친 수(lost)는 수집기 세션 누적값이라 연결마다 **마지막 값**을 쓰고, 다시 붙으면 앞 연결 값에 이어 더한다(D-B5·B20)
//! - 기록 멈춤 중에는 Kernel-Network 이벤트를 표에 넣지 않는다(새 줄·크기). 프로세스·DNS 기억과 상태·셈은 계속(D-B3 변형·B21·B22)
//! - 경로 글자 1024자 상한(앞을 자르고 "…" — 프로그램 이름이 끝에 남게, D-B4·B18)
//! - 잠금 독은 넘긴다(B16) — 실행 스레드의 패닉이 창 명령을 멈추지 않게
use std::sync::{Arc, Mutex, MutexGuard};

use crate::core::net_client::NetState;
use crate::core::net_client_win::Sink;
use crate::core::netconn::{ConnRow, Limits, RawEvent, Table};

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
}

/// 복제해 나눠 쓰는 손잡이(앱 상태·실행 스레드)
#[derive(Clone)]
pub struct NetLink {
    inner: Arc<Mutex<Inner>>,
    paused: Arc<dyn Fn() -> bool + Send + Sync>,
}

impl NetLink {
    /// `paused` = 기록 멈춤인가(앱의 FlowLog와 같은 깃발)
    pub fn new(paused: impl Fn() -> bool + Send + Sync + 'static) -> NetLink {
        let inner = Inner { state: None, table: Table::new(Limits::default()), lost_base: 0, lost_cur: 0, dropped: 0 };
        NetLink { inner: Arc::new(Mutex::new(inner)), paused: Arc::new(paused) }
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

// 1024자를 넘는 경로는 앞을 잘라 "…" + 끝 1023자
fn cap_path(e: &mut RawEvent) {
    if let Some(p) = e.data.get_mut("ImageName") {
        let n = p.chars().count();
        if n > MAX_PATH_CHARS {
            let tail: String = p.chars().skip(n - (MAX_PATH_CHARS - 1)).collect();
            *p = format!("…{tail}");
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
        self.lock().table.push(&e);
    }

    fn status(&self, lost: u64, _unowned: u64) {
        self.lock().lost_cur = lost;
    }

    fn dropped(&self, n: u64) {
        self.lock().dropped = n;
    }
}
