//! [NET-3g] 계정 출처 판정 층(OS를 부르지 않음 — 시험할 수 있게, docs/ai/net3d-cases.md).
//! LOCAL SERVICE 수집기는 프로세스 토큰을 못 읽는다(NET-1c E752). 그래서 "세션 길"로 주인을 정한다(NET-3d E813):
//! - 세션 ≥ 1: 그 세션에 로그온한 사용자의 SID. 세션 표는 **조회 시각 ≥ 프로세스 생성 시각**이고 **로그온 시각 ≤ 생성 시각**일 때만 쓴다(D-U4 — 세션 번호 재사용·낡은 표, U10).
//!   같은 세션의 다른 계정 프로그램(runas)·SYSTEM 프로그램도 그 세션 사용자 몫(D-U1·D-U10 — 구조상).
//! - 세션 0: SCM 서비스 표(조회 시각 ≥ 생성 시각)에서 그 PID의 서비스가 모두 사용자 서비스 아님·시작 계정이 시스템 정확 일치면 시스템(D-U7, U14·U15·U16).
//!   표에 없으면 생성 + 1초 뒤 표까지 기다린 뒤 모름(D-U8, U18). 부모·이미지로는 판정하지 않는다(D-U9, U17).
//! - 처음 목록은 시작 이벤트로 이미 본 PID를 덮지 않는다(D-U2, U4). 놓치면 기억을 모두 버리고 목록을 다시 받는다(D-U3, U5).
//! - 판정 전에 온 그 PID의 이벤트는 잠깐 묶어 둔다(PID마다·모두 상한, 2초). 넘치거나 늦으면 "계정 모름"으로 센다(D-B2 (가)).
//! - [NET-8] 목록의 실행 파일 이름은 그 PID를 판정한 순간 판정 주인에게만 이름 줄로(D-Y2, docs/ai/net8-cases.md P1~P3·P6).
//!   목록마다 줄 수·바이트 상한(D-P11), 넘친 것·판정 못 한 것은 계정 모름에 세지 않음(D-P12).
//!
//! 시각은 ETW 머리와 같은 100ns 시스템 시각.
use crate::core::collector::proc_name_line;
use crate::core::netconn::RawEvent;
use crate::core::route::{owner_of_sid, Owner, Owners, DNS, KN, KP, MAX_PIDS};
use std::collections::HashMap;

/// 판정 대기 이벤트: PID마다 상한
pub const PENDING_PER_PID: usize = 64;
/// 판정 대기 이벤트: 모두 상한
pub const PENDING_TOTAL: usize = 4096;
/// 판정 대기 최대 시간(2초)
pub const PENDING_WAIT: i64 = 20_000_000;
/// 서비스 표에 없는 세션 0 PID를 기다리는 시간, 서비스 표 요청 간격(1초 — D-U8)
pub const SERVICE_GRACE: i64 = 10_000_000;
/// [NET-8] 목록 한 번의 이름 줄 수 상한(D-P11)
pub const MAX_SNAPSHOT_NAMES: usize = 4096;
/// [NET-8] 목록 한 번의 이름 줄 바이트 합 상한(파이프 꼴 길이 + 줄바꿈 — D-P11)
pub const MAX_SNAPSHOT_NAME_BYTES: usize = 1 << 20;
/// 시스템 줄로 배울 때 쓰는 SID
const SYSTEM_SID: &str = "S-1-5-18";
/// 사용자 서비스 종류 비트(SERVICE_USER_SERVICE)
const USER_SERVICE: u32 = 0x40;

/// 프로세스 목록의 한 줄(NtQuerySystemInformation — 프로세스를 열지 않음)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcFact {
    pub pid: u32,
    pub session: u32,
    pub create: i64,
}

/// 세션 표의 한 줄. sid = (이름 → SID 결과, SID 종류) — 사용자 없음·조회 실패면 None
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionFact {
    pub id: u32,
    pub logon: i64,
    pub sid: Option<(String, u32)>,
}

/// 실행 중 서비스 한 줄. start = 시작 계정(설정을 못 읽으면 None)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceFact {
    pub pid: u32,
    pub name: String,
    pub kind: u32,
    pub start: Option<String>,
}

/// OS 쪽에 새로 받아 달라는 것
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Want {
    pub sessions: bool,
    pub services: bool,
    pub snapshot: bool,
}

/// 서비스 시작 계정이 시스템 계정인가 — 대소문자 무시 정확 일치만(D-U7, U16)
pub fn system_start_name(start: &str, service: &str) -> bool {
    const FIXED: [&str; 8] = [
        "localsystem",
        "nt authority\\system",
        "nt authority\\localservice",
        "nt authority\\local service",
        "localservice",
        "nt authority\\networkservice",
        "nt authority\\network service",
        "networkservice",
    ];
    let s = start.to_ascii_lowercase();
    if FIXED.contains(&s.as_str()) {
        return true;
    }
    match s.strip_prefix("nt service\\") {
        Some(n) => !n.is_empty() && n == service.to_ascii_lowercase(),
        None => false,
    }
}

fn name_part_ok(p: &str) -> bool {
    !p.is_empty() && p.trim() == p && !p.chars().any(|c| c.is_control() || matches!(c, '\\' | '@' | '/'))
}

/// 세션 사용자 → LookupAccountNameW에 줄 글자. `도메인\이름` 꼴만(이름만이면 PC 도메인이 잡힘 — U12)
pub fn account_query(domain: &str, user: &str) -> Option<String> {
    (name_part_ok(domain) && name_part_ok(user)).then(|| format!("{domain}\\{user}"))
}

/// 사람 계정 SID인가: 종류 1(SidTypeUser)이고 `S-1-5-21-a-b-c-RID` 꼴(U12 ⓔ),
/// 또는 Entra(회사·학교 Microsoft) `S-1-12-1-a-b-c-d` 꼴 — 정규형 10진 u32 조각 정확히 넷(NET-10 D-E1 (가)·D-E2 (나))
pub fn person_sid(sid: &str, sid_use: u32) -> Option<String> {
    if sid_use != 1 {
        return None;
    }
    if let Some(rest) = sid.strip_prefix("S-1-12-1-") {
        return (four_parts(rest, true)).then(|| sid.to_string());
    }
    let rest = sid.strip_prefix("S-1-5-21-")?;
    four_parts(rest, false).then(|| sid.to_string())
}

/// 조각 정확히 넷, 각 10진 숫자 1~10자리·u32 안. canon이면 앞 0 거부(`0` 하나는 받음)
fn four_parts(rest: &str, canon: bool) -> bool {
    let parts: Vec<&str> = rest.split('-').collect();
    parts.len() == 4
        && parts.iter().all(|x| {
            !x.is_empty()
                && x.len() <= 10
                && x.bytes().all(|b| b.is_ascii_digit())
                && x.parse::<u32>().is_ok()
                && !(canon && x.len() > 1 && x.starts_with('0'))
        })
}

const ENTRA_PREFIX: &str = "S-1-12-";

/// 조회한 도메인과 결과 SID 꼴이 맞나(NET-10 D-E1 (다)): `AzureAD` 도메인이면 `S-1-12-…`만, 그 밖 도메인이면 `S-1-12-…` 아닌 것만
pub fn domain_sid_ok(domain: &str, sid: &str) -> bool {
    domain.eq_ignore_ascii_case("AzureAD") == sid.starts_with(ENTRA_PREFIX)
}

/// 세션 사용자(도메인·이름) → (SID, 종류): `도메인\이름` 조회 뒤 도메인과 꼴이 맞을 때만(조회 못 하는 이름이면 조회기를 부르지 않음)
pub fn session_sid(domain: &str, user: &str, mut lookup: impl FnMut(&str) -> Option<(String, u32)>) -> Option<(String, u32)> {
    let q = account_query(domain, user)?;
    lookup(&q).filter(|(sid, _)| domain_sid_ok(domain, sid))
}

/// 시작 이벤트의 SessionID 칸 → 세션 번호(10진 u32만, 4294967295 거부 — U7)
pub fn parse_session(v: Option<&str>) -> Option<u32> {
    let s = v?;
    if s.is_empty() || s.len() > 10 || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse::<u32>().ok().filter(|n| *n != u32::MAX)
}

pub type Out = Vec<(RawEvent, Owner)>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Src {
    Event,
    Snapshot,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum St {
    Pending,
    Done,
}

struct Proc {
    session: Option<u32>,
    create: i64,
    src: Src,
    state: St,
    /// [NET-8] 목록에서 읽은 실행 파일 이름(판정하면 꺼내 보냄 — 시작 이벤트로 본 것은 None)
    name: Option<String>,
}

enum Dec {
    Sid(String),
    Unknown,
}

struct Wait {
    since: i64,
    events: Vec<(RawEvent, i64)>,
}

pub struct Tracker {
    owners: Owners,
    procs: HashMap<u32, Proc>,
    pending: HashMap<u32, Wait>,
    pending_total: usize,
    sess: Option<(i64, Vec<SessionFact>)>,
    svcs: Option<(i64, HashMap<u32, Vec<ServiceFact>>)>,
    need_snapshot: bool,
    /// Owners 밖에서 센 계정 모름(판정 못 한 시작 줄·넘친 대기·놓친 대기)
    extra: u64,
    /// [NET-8] 보낼 목록 이름(PID, 이름, 판정 주인) — handle이 take_names로 꺼냄
    names: Vec<(u32, String, Owner)>,
    /// [NET-8] 이번 목록에서 내보낸 이름 줄 수·바이트(D-P11 — 목록을 받을 때마다 0)
    names_count: usize,
    names_bytes: usize,
    /// [NET-8] 상한으로 버린 이름 수(계정 모름에 안 셈 — D-P12)
    names_dropped: u64,
}

impl Default for Tracker {
    fn default() -> Tracker {
        Tracker::new()
    }
}

fn num(ev: &RawEvent, k: &str) -> Option<u32> {
    ev.data.get(k).and_then(|v| v.parse::<u32>().ok())
}

// 이벤트의 주인 PID(route.rs와 같은 규칙)
fn event_pid(ev: &RawEvent) -> Option<u32> {
    match ev.provider.as_str() {
        KN => num(ev, "PID"),
        DNS => Some(ev.header_pid),
        KP => num(ev, "ProcessID"),
        _ => None,
    }
}

fn is_start(ev: &RawEvent) -> bool {
    ev.provider == KP && ev.id == 1
}

impl Tracker {
    pub fn new() -> Tracker {
        Tracker {
            owners: Owners::new(),
            procs: HashMap::new(),
            pending: HashMap::new(),
            pending_total: 0,
            sess: None,
            svcs: None,
            need_snapshot: true,
            extra: 0,
            names: Vec::new(),
            names_count: 0,
            names_bytes: 0,
            names_dropped: 0,
        }
    }

    // None = 더 새 표를 기다림
    fn decide(&self, pid: u32, p: &Proc) -> Option<Dec> {
        let Some(s) = p.session else { return Some(Dec::Unknown) };
        if s == 0 {
            let (at, map) = self.svcs.as_ref()?;
            if *at < p.create {
                return None;
            }
            match map.get(&pid) {
                Some(list) => {
                    let system = !list.is_empty()
                        && list.iter().all(|f| f.kind & USER_SERVICE == 0 && f.start.as_deref().is_some_and(|st| system_start_name(st, &f.name)));
                    Some(if system { Dec::Sid(SYSTEM_SID.to_string()) } else { Dec::Unknown })
                }
                None if *at >= p.create.saturating_add(SERVICE_GRACE) => Some(Dec::Unknown),
                None => None,
            }
        } else {
            let (at, list) = self.sess.as_ref()?;
            if *at < p.create {
                return None;
            }
            let sid = list
                .iter()
                .find(|f| f.id == s)
                .filter(|f| f.logon <= p.create)
                .and_then(|f| f.sid.as_ref())
                .and_then(|(sid, u)| person_sid(sid, *u))
                // NET-10 D-E4 (가): 다른 세션도 같은 Entra SID로 풀렸으면(짧은 이름 겹침 — 남의 줄이 샐 수 있음) 모름
                .filter(|sid| !(sid.starts_with(ENTRA_PREFIX) && list.iter().any(|g| g.id != s && g.sid.as_ref().is_some_and(|(o, _)| o == sid))));
            Some(match sid {
                Some(sid) => Dec::Sid(sid),
                None => Dec::Unknown,
            })
        }
    }

    // 판정을 해 보고, 되면 배우고 묶어 둔 이벤트를 내보낸다
    fn settle(&mut self, pid: u32, out: &mut Out) {
        let Some(p) = self.procs.get(&pid) else { return };
        if p.state == St::Done {
            return;
        }
        let Some(d) = self.decide(pid, p) else { return };
        // 시작 이벤트로 배운 것은 다음 틱부터(같은 틱의 늦은 옛 이벤트는 새 주인 아님 — U6 ⓑ)
        let since = if p.src == Src::Event { p.create.saturating_add(1) } else { p.create };
        if let Dec::Sid(sid) = &d {
            self.owners.learn(pid, sid, since);
        }
        let name = self.procs.get_mut(&pid).and_then(|p| {
            p.state = St::Done;
            p.name.take()
        });
        // [NET-8] 목록 이름은 판정한 주인에게만(D-Y2), 그 PID의 묶인 줄보다 먼저 쌓임(D-Y3 — handle이 이름부터 보냄)
        if let (Dec::Sid(sid), Some(name)) = (&d, name) {
            self.queue_name(pid, name, owner_of_sid(sid));
        }
        self.release(pid, Some(&d), out);
    }

    // [NET-8] 이름 줄 하나를 상한 안에서 쌓음(D-P11), 넘치면 버리고 셈(계정 모름 아님 — D-P12)
    fn queue_name(&mut self, pid: u32, name: String, owner: Owner) {
        let Some(line) = proc_name_line(pid, &name) else { return };
        let cost = line.len() + 1;
        if self.names_count >= MAX_SNAPSHOT_NAMES || self.names_bytes.saturating_add(cost) > MAX_SNAPSHOT_NAME_BYTES {
            self.names_dropped = self.names_dropped.saturating_add(1);
            return;
        }
        self.names_count += 1;
        self.names_bytes += cost;
        self.names.push((pid, name, owner));
    }

    // 묶어 둔 이벤트를 내보낸다(d = 그 PID의 판정, None = 시간 지남·버림)
    fn release(&mut self, pid: u32, d: Option<&Dec>, out: &mut Out) {
        let Some(w) = self.pending.remove(&pid) else { return };
        self.pending_total = self.pending_total.saturating_sub(w.events.len());
        for (ev, ts) in w.events {
            self.route_one(ev, ts, d, out);
        }
    }

    fn route_one(&mut self, ev: RawEvent, ts: i64, d: Option<&Dec>, out: &mut Out) {
        if is_start(&ev) {
            // 시작 줄 자신은 판정한 주인에게(지운 뒤 찾지 않음 — U9)
            match d {
                Some(Dec::Sid(sid)) => out.push((ev, owner_of_sid(sid))),
                _ => self.extra = self.extra.saturating_add(1),
            }
            return;
        }
        let end = ev.provider == KP && ev.id == 2;
        let pid = event_pid(&ev);
        if let Some(o) = self.owners.route(&ev, ts) {
            out.push((ev, o));
        }
        if end {
            if let Some(p) = pid {
                if !self.pending.contains_key(&p) {
                    self.procs.remove(&p);
                }
            }
        }
    }

    fn buffer(&mut self, pid: u32, ev: RawEvent, ts: i64) {
        let w = self.pending.entry(pid).or_insert_with(|| Wait { since: ts, events: Vec::new() });
        if w.events.len() >= PENDING_PER_PID || self.pending_total >= PENDING_TOTAL {
            self.extra = self.extra.saturating_add(1);
            return;
        }
        w.events.push((ev, ts));
        self.pending_total += 1;
    }

    // 그 PID의 묶어 둔 이벤트를 모름으로 내보내고 판정 끝으로
    fn expire(&mut self, pid: u32, out: &mut Out) {
        if let Some(p) = self.procs.get_mut(&pid) {
            p.state = St::Done;
            p.name = None;
        }
        self.release(pid, None, out);
    }

    fn insert_proc(&mut self, pid: u32, p: Proc) -> bool {
        if self.procs.len() >= MAX_PIDS * 2 && !self.procs.contains_key(&pid) {
            // 판정 끝난 것은 처음 목록 덮지 않기에만 쓰므로 먼저 버린다(U22)
            self.procs.retain(|_, x| x.state == St::Pending);
            if self.procs.len() >= MAX_PIDS * 2 {
                return false;
            }
        }
        self.procs.insert(pid, p);
        true
    }

    fn waiting(&self, pid: u32) -> bool {
        self.procs.get(&pid).is_some_and(|p| p.state == St::Pending)
    }

    /// ETW 이벤트 하나(칸 거르기 전 data — 시작 이벤트의 SessionID를 씀)
    pub fn event(&mut self, ev: RawEvent, ts: i64) -> Out {
        let mut out = Vec::new();
        if is_start(&ev) {
            let pid = match num(&ev, "ProcessID") {
                Some(p) if p != 0 && p != 4 => p,
                _ => {
                    if let Some(o) = self.owners.route(&ev, ts) {
                        out.push((ev, o));
                    }
                    return out;
                }
            };
            // 옛 프로세스(같은 PID)의 대기는 모름으로 끝냄
            self.expire(pid, &mut out);
            self.owners.forget(pid);
            let session = parse_session(ev.data.get("SessionID").map(|s| s.as_str()));
            if !self.insert_proc(pid, Proc { session, create: ts, src: Src::Event, state: St::Pending, name: None }) {
                self.extra = self.extra.saturating_add(1);
                return out;
            }
            match self.procs.get(&pid).and_then(|p| self.decide(pid, p)) {
                Some(d) => {
                    if let Dec::Sid(sid) = &d {
                        self.owners.learn(pid, sid, ts.saturating_add(1));
                    }
                    if let Some(p) = self.procs.get_mut(&pid) {
                        p.state = St::Done;
                    }
                    self.route_one(ev, ts, Some(&d), &mut out);
                }
                None => self.buffer(pid, ev, ts),
            }
            return out;
        }
        if let Some(pid) = event_pid(&ev) {
            if self.waiting(pid) {
                self.buffer(pid, ev, ts);
                return out;
            }
        }
        self.route_one(ev, ts, None, &mut out);
        out
    }

    fn settle_all(&mut self, zero: bool, out: &mut Out) {
        let mut pids: Vec<u32> = self
            .procs
            .iter()
            .filter(|(_, p)| p.state == St::Pending && p.session.is_some_and(|s| (s == 0) == zero))
            .map(|(k, _)| *k)
            .collect();
        pids.sort_unstable();
        for pid in pids {
            self.settle(pid, out);
        }
    }

    /// 세션 표(조회 시각 `at`)
    pub fn sessions(&mut self, at: i64, list: Vec<SessionFact>) -> Out {
        self.sess = Some((at, list));
        let mut out = Vec::new();
        self.settle_all(false, &mut out);
        out
    }

    /// 서비스 표(조회 시각 `at`)
    pub fn services(&mut self, at: i64, list: Vec<ServiceFact>) -> Out {
        let mut map: HashMap<u32, Vec<ServiceFact>> = HashMap::new();
        for f in list {
            if f.pid != 0 {
                map.entry(f.pid).or_default().push(f);
            }
        }
        self.svcs = Some((at, map));
        let mut out = Vec::new();
        self.settle_all(true, &mut out);
        out
    }

    /// 처음(또는 놓친 뒤) 프로세스 목록 — 시작 이벤트로 본 PID는 덮지 않음(D-U2)
    pub fn snapshot(&mut self, at: i64, list: Vec<ProcFact>) -> Out {
        self.snapshot_named(at, list.into_iter().map(|f| (f, None)).collect())
    }

    /// [NET-8] 이름이 붙은 목록. 판정한 PID의 이름만 그 주인에게(take_names). 이름 줄 상한은 목록마다 새로 셈(D-P11)
    pub fn snapshot_named(&mut self, _at: i64, list: Vec<(ProcFact, Option<String>)>) -> Out {
        self.need_snapshot = false;
        self.names_count = 0;
        self.names_bytes = 0;
        let mut out = Vec::new();
        for (f, name) in list {
            if f.pid == 0 || f.pid == 4 {
                continue;
            }
            match self.procs.get(&f.pid) {
                Some(p) if p.src == Src::Event => continue,
                Some(p) if p.create == f.create => continue,
                _ => {}
            }
            self.owners.forget(f.pid);
            if !self.insert_proc(f.pid, Proc { session: Some(f.session), create: f.create, src: Src::Snapshot, state: St::Pending, name }) {
                continue;
            }
            self.settle(f.pid, &mut out);
        }
        out
    }

    /// [NET-8] 쌓인 목록 이름(PID, 이름, 판정 주인)을 꺼냄 — handle이 이벤트 줄보다 먼저 보냄(D-Y3)
    pub fn take_names(&mut self) -> Vec<(u32, String, Owner)> {
        std::mem::take(&mut self.names)
    }

    /// [NET-8] 상한으로 버린 목록 이름 수(D-P11 — 계정 모름과 따로)
    pub fn names_dropped(&self) -> u64 {
        self.names_dropped
    }

    /// 시간이 지난 대기를 모름으로 끝냄
    pub fn tick(&mut self, now: i64) -> Out {
        let mut late: Vec<u32> = self.pending.iter().filter(|(_, w)| w.since.saturating_add(PENDING_WAIT) <= now).map(|(k, _)| *k).collect();
        late.sort_unstable();
        let mut out = Vec::new();
        for pid in late {
            self.expire(pid, &mut out);
        }
        out
    }

    /// 이벤트를 놓쳤다: 기억·목록·대기를 모두 버리고 목록을 다시 받는다(D-U3)
    pub fn lost(&mut self) {
        self.owners.clear();
        let dropped: usize = self.pending.values().map(|w| w.events.len()).sum();
        self.extra = self.extra.saturating_add(dropped as u64);
        self.pending.clear();
        self.pending_total = 0;
        self.procs.clear();
        self.need_snapshot = true;
    }

    /// OS 쪽에 새로 받아 달라는 것(서비스 표는 1초에 한 번 이하 — D-U8)
    pub fn wants(&self, now: i64) -> Want {
        let mut w = Want { snapshot: self.need_snapshot, ..Want::default() };
        for p in self.procs.values().filter(|p| p.state == St::Pending) {
            match p.session {
                Some(0) => {
                    let need = self.svcs.as_ref().is_none_or(|(at, _)| *at < p.create.saturating_add(SERVICE_GRACE));
                    let may = self.svcs.as_ref().is_none_or(|(at, _)| now >= at.saturating_add(SERVICE_GRACE));
                    if need && may {
                        w.services = true;
                    }
                }
                Some(_) if self.sess.as_ref().is_none_or(|(at, _)| *at < p.create) => w.sessions = true,
                _ => {}
            }
        }
        w
    }

    /// 계정을 몰라 보내지 않은 이벤트 수
    pub fn unknown(&self) -> u64 {
        self.owners.unknown().saturating_add(self.extra)
    }
}
