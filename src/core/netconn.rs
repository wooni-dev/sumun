//! [NET-2] ETW 이벤트 조각 → 화면용 연결 줄(docs/ai/net-cases.md N24~N30, 결정 D10·D12·D13).
//! 입력 꼴은 net0·net1 실측의 칸 그대로(NET-T 기록 재생 줄 `{provider,id,header_pid,data}`):
//! - Kernel-Network: **내용의 PID 칸**이 프로그램(머리 PID는 늘 4 등 — NET-1). 일반 권한은 이 공급자로 쓸 수 없다(NET-1 E730).
//! - DNS-Client: **머리 PID**가 물어본 프로그램. 아무 프로그램이나 가짜를 쓸 수 있지만 머리 PID가 쓴 프로그램이다(NET-1 E729)
//!   → 이름은 같은 PID의 연결에만 붙인다(D12).
//! - Kernel-Process 1(시작)·2(끝): PID → 실행 파일. 끝나면 그 PID의 이름·DNS를 지우고, 다시 쓰인 PID는 새 세대로 센다(N30).
//! 패닉하지 않는다: 형이 틀린 이벤트는 버리고 센다(N26). 줄·프로그램·DNS 수에 상한(N28·D11), 지운 줄 수와 프로그램 합계는 남긴다(N29·D13).
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

const KN: &str = "Microsoft-Windows-Kernel-Network";
const DNS: &str = "Microsoft-Windows-DNS-Client";
const KP: &str = "Microsoft-Windows-Kernel-Process";
/// 기억하는 프로세스 수 상한(시작 기록) — 끝 기록을 놓쳐도 메모리가 늘지 않게
const MAX_PROCS: usize = 8_192;
/// [NET-15] UDP 줄은 마지막 이벤트 뒤 이만큼 조용하면 끝(D-H1 ④)
pub const UDP_QUIET_MS: u64 = 60_000;

/// 수집기가 보내는 이벤트 하나(ETW 칸 이름·글자 그대로)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawEvent {
    pub provider: String,
    pub id: u32,
    pub header_pid: u32,
    pub data: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Line {
    provider: String,
    id: u32,
    header_pid: u32,
    data: BTreeMap<String, String>,
}

impl RawEvent {
    /// JSON 한 줄. 칸이 빠지거나 더 있거나, 형이 다르거나(data 값은 글자만), 깨진 유니코드면 None
    pub fn from_json_line(line: &str) -> Option<RawEvent> {
        let l: Line = serde_json::from_str(line).ok()?;
        Some(RawEvent { provider: l.provider, id: l.id, header_pid: l.header_pid, data: l.data })
    }
}

/// 상한(D11 — 숫자는 NET 보고서에서 다시 정한다)
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_conns: usize,
    pub max_progs: usize,
    pub max_dns: usize,
    pub max_answer_addrs: usize,
    pub max_name: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_conns: 10_000, max_progs: 1_000, max_dns: 4_096, max_answer_addrs: 64, max_name: 253 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Proto {
    Tcp,
    Udp,
}

/// 화면 한 줄 = 한 연결(같은 프로그램 세대·프로토콜·상대·두 포트)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnRow {
    pub id: u64,
    pub pid: u32,
    /// 실행 파일 이름(`curl.exe`), 시작 기록이 없으면 `(pid N)`, PID 0·4는 `System`
    pub prog: String,
    /// 시작 기록의 전체 경로(장치 경로 꼴, 없으면 빈 글자) — D3
    pub path: String,
    pub proto: Proto,
    pub addr: IpAddr,
    pub port: u16,
    /// 같은 PID가 찾은 이름(D12)
    pub name: Option<String>,
    pub sent: u64,
    pub recv: u64,
    /// [NET-6] 바뀜 번호: 줄이 생기거나 크기가 바뀔 때마다 표 전체에서 새 번호(창이 바뀐 줄만 이어 받게 — D-V1)
    pub rev: u64,
    /// [NET-7] 줄을 처음 만든 시각(유닉스 밀리초 — 앱이 이벤트를 받은 PC 시계, D-W1 (가)). 모르면 0(D-W2). 크기가 바뀌어도 그대로(D-W4)
    pub started: u64,
    pub listed: bool,
    /// [NET-15] 끝난 시각(유닉스 밀리초, 살아 있으면 0 — D-H1·D-H2)
    pub ended: u64,
    /// [NET-15] 마지막 이벤트 시각(UDP 조용함 — D-H1 ④)
    pub last: u64,
}

impl ConnRow {
    /// `이름:포트`, 이름이 없으면 `주소:포트`(IPv6는 `[주소]:포트`)
    pub fn peer(&self) -> String {
        match (&self.name, self.addr) {
            (Some(n), _) => format!("{n}:{}", self.port),
            (None, IpAddr::V4(a)) => format!("{a}:{}", self.port),
            (None, IpAddr::V6(a)) => format!("[{a}]:{}", self.port),
        }
    }
}

/// 프로그램별 합계 — 줄이 밀려나도 남는다(D13)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProgSummary {
    pub prog: String,
    pub path: String,
    pub sent: u64,
    pub recv: u64,
    /// 만든 연결 줄 수
    pub conns: u64,
    pub listed: bool,
}

#[derive(Clone)]
struct Proc {
    prog: String,
    path: String,
    gen: u64,
    // [NET-12] 목록 이름(경로 모름 — D-P3)
    listed: bool,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct Key {
    pid: u32,
    gen: u64,
    proto: Proto,
    addr: IpAddr,
    dport: u16,
    sport: u16,
}

enum Dir {
    Open,
    Sent,
    Recv,
    // [NET-15] TCP 끊김(13·29) — 그 열쇠의 줄을 끝냄, 없으면 아무것도 안 만듦(D-H1 ③)
    Close,
}

pub struct Table {
    limits: Limits,
    procs: HashMap<u32, Proc>,
    proc_order: VecDeque<(u32, u64)>,
    next_gen: u64,
    dns: HashMap<(u32, IpAddr), (String, u64)>,
    dns_order: VecDeque<((u32, IpAddr), u64)>,
    dns_seq: u64,
    by_key: HashMap<Key, u64>,
    rows: BTreeMap<u64, (Key, ConnRow)>,
    next_id: u64,
    next_rev: u64,
    // 프로그램 합계 → (합계, 마지막으로 쓴 차례(지울 때), rev(마지막으로 바꾼 줄 변경의 rev — NET-6b))
    progs: HashMap<String, (ProgSummary, u64, u64)>,
    prog_seq: u64,
    dropped: u64,
    evicted: u64,
    lost: u64,
    // [NET-7] 지금 반영하는 이벤트의 시각(push_at)
    now: u64,
    // [NET-13] 채울 줄 색인(D-Q1): (PID, 주소) → 이름 없이 만든 그 PID 지금 세대의 줄 id. 세대가 바뀌면 그 PID 몫을 지운다
    pending: HashMap<(u32, IpAddr), Vec<u64>>,
    // [NET-13] 멈춤 중(D-Q3 — 답은 DNS 기억에만, 풀릴 때 채움)
    hold: bool,
    // [NET-13] 채우기가 건드린 줄 수 누계(P29 대리 지표)
    fill_touches: u64,
    // [NET-15] PID → 그 PID의 살아 있는 줄 id(프로그램 끝·새 시작에 표 전체를 훑지 않게)
    live_by_pid: HashMap<u32, Vec<u64>>,
    // [NET-15] 이 시각 전에는 끝날 UDP 줄이 없음(D-H7 — tick이 자주 불려도 훑지 않게)
    udp_deadline: u64,
    // [NET-15] 멈춤이 풀린 뒤 첫 tick에서 살아 있는 UDP 줄의 마지막 시각을 그때로(D-H4)
    udp_refresh: bool,
}

impl Table {
    pub fn new(limits: Limits) -> Table {
        Table {
            limits,
            procs: HashMap::new(),
            proc_order: VecDeque::new(),
            next_gen: 1,
            dns: HashMap::new(),
            dns_order: VecDeque::new(),
            dns_seq: 0,
            by_key: HashMap::new(),
            rows: BTreeMap::new(),
            next_id: 1,
            next_rev: 1,
            progs: HashMap::new(),
            prog_seq: 0,
            dropped: 0,
            evicted: 0,
            lost: 0,
            now: 0,
            pending: HashMap::new(),
            hold: false,
            fill_touches: 0,
            live_by_pid: HashMap::new(),
            udp_deadline: u64::MAX,
            udp_refresh: false,
        }
    }

    /// 이벤트 하나를 반영한다. 모르는 공급자·Id는 무시(셈 안 함), 아는 Id의 칸이 틀리면 버리고 센다.
    /// [NET-7] 이 이벤트로 새 줄이 생기면 그 줄의 시작 시각을 `at_ms`로 적는다
    pub fn push_at(&mut self, ev: &RawEvent, at_ms: u64) {
        self.now = at_ms;
        self.push_inner(ev);
    }

    /// 시각 없이 반영한다(새 줄의 시작 시각 0)
    pub fn push(&mut self, ev: &RawEvent) {
        self.push_at(ev, 0);
    }

    fn push_inner(&mut self, ev: &RawEvent) {
        let ok = match ev.provider.as_str() {
            KN => self.net(ev),
            DNS if ev.id == 3008 => self.dns_answer(ev),
            KP if ev.id == 1 || ev.id == 2 => self.process(ev),
            _ => true,
        };
        if !ok {
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    /// 오래된 것부터
    pub fn conns(&self) -> Vec<ConnRow> {
        self.rows.values().map(|(_, r)| r.clone()).collect()
    }

    /// [NET-6] rev가 after보다 큰 줄을 rev 차례로, `keep(줄)`이 false를 돌려주면 거기서 멈춘다(창 명령의 줄 수·바이트 상한 — D-V1)
    pub fn changed_since(&self, after: u64, mut keep: impl FnMut(&ConnRow) -> bool) -> Vec<ConnRow> {
        let mut hit: Vec<&ConnRow> = self.rows.values().map(|(_, r)| r).filter(|r| r.rev > after).collect();
        hit.sort_unstable_by_key(|r| r.rev);
        let mut out = Vec::new();
        for r in hit {
            if !keep(r) {
                break;
            }
            out.push(r.clone());
        }
        out
    }

    pub fn programs(&self) -> Vec<ProgSummary> {
        self.progs.values().map(|(p, _, _)| p.clone()).collect()
    }

    /// [NET-6b] rev가 (lo, hi] 안인 프로그램 합계를 rev 차례로(D-V7). 합계의 rev는 그 합계를 마지막으로 바꾼 줄 변경의 rev와 같은 번호라,
    /// 창이 줄의 rev로 이어 받으면 합계도 빠짐없이 받는다 — 그 줄이 밀려나 없어져도(V12)
    pub fn programs_between(&self, lo: u64, hi: u64) -> Vec<(u64, ProgSummary)> {
        let mut out: Vec<(u64, ProgSummary)> = self.progs.values().filter(|(_, _, r)| *r > lo && *r <= hi).map(|(p, _, r)| (*r, p.clone())).collect();
        out.sort_unstable_by_key(|(r, _)| *r);
        out
    }

    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    /// [NET-13] 기록 멈춤(D-P8 (가)·D-Q3): 멈춘 동안 DNS 답은 기억에만 두고 줄은 바꾸지 않는다.
    /// 멈춤이 풀리는 순간 색인의 열쇠마다 DNS 기억에 이름이 있으면 채운다(한 번, 색인 크기만큼)
    pub fn set_hold(&mut self, hold: bool) {
        let was = self.hold;
        self.hold = hold;
        if was && !hold {
            self.udp_refresh = true;
            let keys: Vec<(u32, IpAddr)> = self.pending.keys().copied().collect();
            for k in keys {
                if let Some((n, _)) = self.dns.get(&k).cloned() {
                    self.fill(k, &n);
                }
            }
        }
    }

    /// [NET-15] UDP 조용함 훑기(D-H1 ④·D-H4·D-H7): 마지막 이벤트 뒤 UDP_QUIET_MS 조용한 살아 있는 UDP 줄을 끝낸다(끝 시각 = 마지막 이벤트 시각).
    /// 멈춤 중에는 세지 않고, 풀린 뒤 첫 tick에서 살아 있는 UDP 줄의 마지막 시각을 그때로 한다. 끝날 줄이 생길 수 없는 시각이면 훑지 않는다
    pub fn tick(&mut self, now: u64) {
        if self.hold {
            return;
        }
        if self.udp_refresh {
            self.udp_refresh = false;
            for (_, r) in self.rows.values_mut() {
                if r.proto == Proto::Udp && r.ended == 0 {
                    r.last = now;
                }
            }
            self.udp_deadline = now.saturating_add(UDP_QUIET_MS);
            return;
        }
        if now < self.udp_deadline {
            return;
        }
        let mut done = Vec::new();
        let mut next = u64::MAX;
        for (id, (_, r)) in self.rows.iter() {
            if r.proto != Proto::Udp || r.ended != 0 {
                continue;
            }
            let due = r.last.saturating_add(UDP_QUIET_MS);
            if due <= now {
                done.push((*id, r.last));
            } else {
                next = next.min(due);
            }
        }
        self.udp_deadline = next;
        for (id, last) in done {
            self.end_row(id, last);
        }
    }

    // [NET-15] 줄 하나를 끝낸다(D-H2·D-H3): ended·새 rev, 열쇠 색인·PID 색인·채울 줄 색인에서 뺌. 이미 끝났으면 아무것도 안 함
    fn end_row(&mut self, id: u64, at: u64) {
        let Some((key, row)) = self.rows.get_mut(&id) else { return };
        if row.ended != 0 {
            return;
        }
        row.ended = at.max(1);
        row.rev = self.next_rev;
        self.next_rev += 1;
        let key = key.clone();
        if self.by_key.get(&key) == Some(&id) {
            self.by_key.remove(&key);
        }
        if let Some(v) = self.live_by_pid.get_mut(&key.pid) {
            v.retain(|x| *x != id);
            if v.is_empty() {
                self.live_by_pid.remove(&key.pid);
            }
        }
        let pk = (key.pid, key.addr);
        if let Some(v) = self.pending.get_mut(&pk) {
            v.retain(|x| *x != id);
            if v.is_empty() {
                self.pending.remove(&pk);
            }
        }
    }

    // [NET-15] 그 PID의 살아 있는 줄을 모두 끝낸다(D-H1 ①②)
    fn end_pid(&mut self, pid: u32) {
        let Some(ids) = self.live_by_pid.remove(&pid) else { return };
        let at = self.now;
        for id in ids {
            self.end_row(id, at);
        }
    }

    /// [NET-13] 채우기가 건드린 줄 수 누계(P29 — 한 답이 건드리는 줄 = 그 열쇠의 줄)
    pub fn fill_touches(&self) -> u64 {
        self.fill_touches
    }

    // [NET-13] (PID, 주소)의 이름 빈 줄만 채운다(D-P10 (가)). 채운 줄은 name·rev만 바뀐다(D-Q4). 열쇠는 지운다
    fn fill(&mut self, key: (u32, IpAddr), name: &str) {
        if self.hold {
            return;
        }
        let Some(ids) = self.pending.remove(&key) else { return };
        for id in ids {
            let Some((_, row)) = self.rows.get_mut(&id) else { continue };
            // [NET-15] 끝난 줄은 채우지 않음(D-H3)
            if row.ended != 0 {
                continue;
            }
            self.fill_touches = self.fill_touches.saturating_add(1);
            if row.name.is_none() {
                row.name = Some(name.to_string());
                row.rev = self.next_rev;
                self.next_rev += 1;
            }
        }
    }

    // [NET-13] 그 PID의 세대가 바뀜 — 옛 세대 줄은 그 뒤 답으로 채우지 않는다(D-P9 (가), P24·P25)
    fn forget_pending(&mut self, pid: u32) {
        self.pending.retain(|(p, _), _| *p != pid);
    }

    /// 줄 수(복제하지 않음 — NET-4b B12)
    pub fn len(&self) -> usize {
        self.rows.len()
    }

    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    pub fn evicted(&self) -> u64 {
        self.evicted
    }

    /// ETW 버퍼에서 놓친 이벤트 수(수집기가 알려 줌)
    pub fn add_lost(&mut self, n: u64) {
        self.lost = self.lost.saturating_add(n);
    }

    pub fn lost(&self) -> u64 {
        self.lost
    }

    // Kernel-Network. false = 칸이 틀림
    fn net(&mut self, ev: &RawEvent) -> bool {
        let (proto, v6, dir) = match ev.id {
            12 => (Proto::Tcp, false, Dir::Open),
            10 => (Proto::Tcp, false, Dir::Sent),
            11 => (Proto::Tcp, false, Dir::Recv),
            28 => (Proto::Tcp, true, Dir::Open),
            26 => (Proto::Tcp, true, Dir::Sent),
            27 => (Proto::Tcp, true, Dir::Recv),
            42 => (Proto::Udp, false, Dir::Sent),
            43 => (Proto::Udp, false, Dir::Recv),
            58 => (Proto::Udp, true, Dir::Sent),
            59 => (Proto::Udp, true, Dir::Recv),
            13 => (Proto::Tcp, false, Dir::Close),
            29 => (Proto::Tcp, true, Dir::Close),
            // 복사(18·34)는 받음과 같은 바이트를 또 낸다(NET-0) — 크기에 안 더함. 끊김·재전송 등도 무시
            _ => return true,
        };
        let d = &ev.data;
        let Some(pid) = d.get("PID").and_then(|v| v.parse::<u32>().ok()) else { return false };
        let Some(size) = d.get("size").and_then(|v| v.parse::<u64>().ok()) else { return false };
        let Some(addr) = d.get("daddr").and_then(|v| if v6 { addr6(v) } else { addr4(v) }) else { return false };
        let Some(dport) = d.get("dport").and_then(|v| port(v)) else { return false };
        let sport = match d.get("sport") {
            None => 0,
            Some(v) => match port(v) {
                Some(p) => p,
                None => return false,
            },
        };
        let addr = unmap(addr);
        if is_loopback(addr) {
            return true; // D10: 내 PC 안 연결은 줄로 만들지 않는다
        }
        let gen = self.procs.get(&pid).map(|p| p.gen).unwrap_or(0);
        let key = Key { pid, gen, proto, addr, dport, sport };
        if let Dir::Close = dir {
            if let Some(&id) = self.by_key.get(&key) {
                let at = self.now;
                self.end_row(id, at);
            }
            return true;
        }
        let id = match self.by_key.get(&key) {
            Some(&id) => id,
            None => self.open(key.clone()),
        };
        let (sent, recv) = match dir {
            Dir::Open | Dir::Close => (0, 0),
            Dir::Sent => (size, 0),
            Dir::Recv => (0, size),
        };
        if proto == Proto::Udp {
            self.udp_deadline = self.udp_deadline.min(self.now.saturating_add(UDP_QUIET_MS));
        }
        let mut prog_key = String::new();
        let mut new_rev = None;
        if let Some((_, row)) = self.rows.get_mut(&id) {
            row.last = self.now;
            let (s0, r0) = (row.sent, row.recv);
            row.sent = row.sent.saturating_add(sent);
            row.recv = row.recv.saturating_add(recv);
            if (row.sent, row.recv) != (s0, r0) {
                row.rev = self.next_rev;
                self.next_rev += 1;
                new_rev = Some(row.rev);
            }
            prog_key = summary_key(&row.prog, &row.path, row.listed);
        }
        self.prog_seq += 1;
        if let Some((p, seq, rev)) = self.progs.get_mut(&prog_key) {
            let (s0, r0) = (p.sent, p.recv);
            p.sent = p.sent.saturating_add(sent);
            p.recv = p.recv.saturating_add(recv);
            *seq = self.prog_seq;
            // 합계가 실제로 바뀌었을 때만 줄과 같은 rev로(포화로 그대로면 다시 보내지 않음)
            if let (Some(r), true) = (new_rev, (p.sent, p.recv) != (s0, r0)) {
                *rev = r;
            }
        }
        true
    }

    // 새 줄. 상한을 넘으면 가장 오래된 줄부터 지운다
    fn open(&mut self, key: Key) -> u64 {
        let (prog, path, listed) = match (self.procs.get(&key.pid), key.pid) {
            (Some(p), _) => (p.prog.clone(), p.path.clone(), p.listed),
            (None, 0) | (None, 4) => ("System".to_string(), String::new(), false),
            (None, pid) => (format!("(pid {pid})"), String::new(), false),
        };
        let name = self.dns.get(&(key.pid, key.addr)).map(|(n, _)| n.clone());
        let id = self.next_id;
        self.next_id += 1;
        let rev = self.next_rev;
        self.next_rev += 1;
        if name.is_none() {
            self.pending.entry((key.pid, key.addr)).or_default().push(id);
        }
        let row = ConnRow { id, pid: key.pid, prog: prog.clone(), path: path.clone(), proto: key.proto, addr: key.addr, port: key.dport, name, sent: 0, recv: 0, rev, started: self.now, listed, ended: 0, last: self.now };
        self.by_key.insert(key.clone(), id);
        self.live_by_pid.entry(key.pid).or_default().push(id);
        self.rows.insert(id, (key, row));
        while self.rows.len() > self.limits.max_conns.max(1) {
            if let Some((old, (k, _))) = self.rows.pop_first() {
                // [NET-15] 끝난 옛 줄이면 색인이 같은 열쇠의 새 줄을 가리킬 수 있다 — 그 줄을 가리킬 때만 지움(D-H3)
                if self.by_key.get(&k) == Some(&old) {
                    self.by_key.remove(&k);
                }
                if let Some(v) = self.live_by_pid.get_mut(&k.pid) {
                    v.retain(|x| *x != old);
                    if v.is_empty() {
                        self.live_by_pid.remove(&k.pid);
                    }
                }
                self.evicted = self.evicted.saturating_add(1);
                // [NET-13] 지운 줄은 색인에서도 뺀다(D-Q2 — 되살리기 0, P31)
                let pk = (k.pid, k.addr);
                if let Some(v) = self.pending.get_mut(&pk) {
                    v.retain(|x| *x != old);
                    if v.is_empty() {
                        self.pending.remove(&pk);
                    }
                }
            }
        }
        // 프로그램 합계: 없으면 만들고, 상한을 넘으면 가장 오래 안 쓴 것부터 지운다
        let sk = summary_key(&prog, &path, listed);
        self.prog_seq += 1;
        let seq = self.prog_seq;
        let entry = self.progs.entry(sk.clone()).or_insert_with(|| (ProgSummary { prog, path, sent: 0, recv: 0, conns: 0, listed }, seq, rev));
        entry.0.conns = entry.0.conns.saturating_add(1);
        entry.1 = seq;
        entry.2 = rev;
        while self.progs.len() > self.limits.max_progs.max(1) {
            let oldest = self.progs.iter().filter(|(k, _)| **k != sk).min_by_key(|(_, (_, s, _))| *s).map(|(k, _)| k.clone());
            match oldest {
                Some(k) => {
                    self.progs.remove(&k);
                }
                None => break,
            }
        }
        id
    }

    // DNS-Client 3008(질의 끝남): 머리 PID의 (주소 → 이름)
    fn dns_answer(&mut self, ev: &RawEvent) -> bool {
        let Some(qname) = ev.data.get("QueryName") else { return false };
        let name = normalize(qname, self.limits.max_name);
        let pid = ev.header_pid;
        let results = ev.data.get("QueryResults").map(String::as_str).unwrap_or("");
        let mut taken = 0;
        for item in results.split(';') {
            if taken >= self.limits.max_answer_addrs {
                break;
            }
            let item = item.trim();
            // 빈 조각, CNAME 같은 "type: n 이름" 조각은 주소가 아니다
            let Ok(addr) = item.parse::<IpAddr>() else { continue };
            taken += 1;
            let key = (pid, unmap(addr));
            self.dns_seq += 1;
            self.dns.insert(key, (name.clone(), self.dns_seq));
            self.dns_order.push_back((key, self.dns_seq));
            // [NET-13] 줄이 먼저 생긴 경우: 같은 PID 지금 세대의 이름 빈 줄을 채움(D-Q1)
            self.fill(key, &name);
            while self.dns.len() > self.limits.max_dns.max(1) {
                let Some((k, s)) = self.dns_order.pop_front() else { break };
                if self.dns.get(&k).map(|(_, cur)| *cur == s).unwrap_or(false) {
                    self.dns.remove(&k);
                }
            }
            // 지워진 차례 기록이 쌓이지 않게(같은 열쇠를 여러 번 넣은 경우)
            if self.dns_order.len() > self.limits.max_dns.max(1) * 4 {
                let dns = &self.dns;
                self.dns_order.retain(|(k, s)| dns.get(k).map(|(_, cur)| cur == s).unwrap_or(false));
            }
        }
        true
    }

    // Kernel-Process 1(시작)·2(끝)
    /// [NET-12] 목록 이름 줄(D-P5 (다)·D-P6 (나)): 기록 이름과 같으면 아무것도 안 함(줄·rev·DNS 그대로 — P5·P17·P18),
    /// 다르면(또는 기록 없음) 새 세대 목록 이름. 기록이 있던 PID면 그 DNS 기억을 지운다(KP 1과 같게). 기존 줄은 바꾸지 않는다
    pub fn proc_name(&mut self, pid: u32, name: &str) {
        if pid == 0 || pid == 4 || name.is_empty() {
            return;
        }
        let had = match self.procs.get(&pid) {
            Some(p) if p.prog == name => return,
            Some(_) => true,
            None => false,
        };
        if had {
            self.procs.remove(&pid);
            self.dns.retain(|(p, _), _| *p != pid);
        }
        self.forget_pending(pid);
        self.add_proc(pid, name.to_string(), String::new(), true);
    }

    fn add_proc(&mut self, pid: u32, prog: String, path: String, listed: bool) {
        let gen = self.next_gen;
        self.next_gen += 1;
        self.procs.insert(pid, Proc { prog, path, gen, listed });
        self.proc_order.push_back((pid, gen));
        while self.procs.len() > MAX_PROCS {
            let Some((p, g)) = self.proc_order.pop_front() else { break };
            if self.procs.get(&p).map(|x| x.gen == g).unwrap_or(false) {
                self.procs.remove(&p);
            }
        }
        if self.proc_order.len() > MAX_PROCS * 4 {
            let procs = &self.procs;
            self.proc_order.retain(|(p, g)| procs.get(p).map(|x| x.gen == *g).unwrap_or(false));
        }
    }

    fn process(&mut self, ev: &RawEvent) -> bool {
        let Some(pid) = ev.data.get("ProcessID").and_then(|v| v.parse::<u32>().ok()) else { return false };
        let path = ev.data.get("ImageName").cloned().unwrap_or_default();
        let prog = path.rsplit(['\\', '/']).next().unwrap_or("").to_string();
        let prog = if prog.is_empty() { format!("(pid {pid})") } else { prog };
        // [NET-12] 목록 이름으로 본 같은 프로세스의 시작 이벤트(P5): 이름이 같으면 세대·DNS 그대로 경로만 채움
        if ev.id == 1 {
            if let Some(p) = self.procs.get_mut(&pid) {
                if p.listed && p.prog == prog {
                    p.path = path;
                    p.listed = false;
                    return true;
                }
            }
        }
        self.procs.remove(&pid);
        self.dns.retain(|(p, _), _| *p != pid);
        self.forget_pending(pid);
        // [NET-15] 프로그램 끝·같은 PID 새 시작(끝을 놓침) → 그 PID의 살아 있는 줄 끝(D-H1 ①②)
        self.end_pid(pid);
        if ev.id == 2 {
            return true;
        }
        self.add_proc(pid, prog, path, false);
        true
    }
}

// 합계 열쇠: 경로 있는 줄·시작 기록 없는 이름·목록 이름(D-P3)은 서로 다른 공간 — 이름 글자가 같아도 섞이지 않는다(P8)
fn summary_key(prog: &str, path: &str, listed: bool) -> String {
    if listed {
        format!("l:{prog}")
    } else if path.is_empty() {
        format!("n:{prog}")
    } else {
        format!("p:{path}")
    }
}

/// [NET-16] Kernel-Network 이벤트의 (PID, 상대 주소, dport, sport) — 앱 표(`Table::net`)와 같은 해석(::ffff: 풀기, sport 없으면 0).
/// 수집기가 보낸 TCP 연결 열쇠를 기억할 때 쓴다(D-K1 (다)). 칸이 틀리면 None
pub fn kn_conn(ev: &RawEvent, v6: bool) -> Option<(u32, IpAddr, u16, u16)> {
    let d = &ev.data;
    let pid = d.get("PID")?.parse::<u32>().ok()?;
    let addr = d.get("daddr").and_then(|v| if v6 { addr6(v) } else { addr4(v) })?;
    let dport = port(d.get("dport")?)?;
    let sport = match d.get("sport") {
        None => 0,
        Some(v) => port(v)?,
    };
    Some((pid, unmap(addr), dport, sport))
}

// IPv4: 십진 숫자, 첫 바이트가 낮은 자리(net0 실측)
fn addr4(v: &str) -> Option<IpAddr> {
    if v.is_empty() || !v.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u32 = v.parse().ok()?;
    Some(IpAddr::V4(Ipv4Addr::from(n.to_le_bytes())))
}

// IPv6: 32자리 16진(앞 바이트부터)
fn addr6(v: &str) -> Option<IpAddr> {
    if v.len() != 32 || !v.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut b = [0u8; 16];
    for (i, out) in b.iter_mut().enumerate() {
        *out = u8::from_str_radix(&v[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(IpAddr::V6(Ipv6Addr::from(b)))
}

// 포트: 바이트가 뒤집힌 십진 숫자
fn port(v: &str) -> Option<u16> {
    if v.is_empty() || !v.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u32 = v.parse().ok()?;
    let p = u16::try_from(n).ok()?;
    Some(p.swap_bytes())
}

// ::ffff:a.b.c.d는 IPv4로 본다(DNS 답과 연결 주소를 같은 꼴로)
fn unmap(a: IpAddr) -> IpAddr {
    match a {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6(v6),
        },
        v4 => v4,
    }
}

fn is_loopback(a: IpAddr) -> bool {
    match a {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => v6.is_loopback(),
    }
}

// 소문자·끝 점 없음, 길면 잘림 표시(N27)
fn normalize(name: &str, max: usize) -> String {
    let n = name.to_lowercase();
    let n = n.trim_end_matches('.');
    if n.chars().count() > max {
        let mut s: String = n.chars().take(max).collect();
        s.push('…');
        s
    } else {
        n.to_string()
    }
}
