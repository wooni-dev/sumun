//! [NET-3b] 이벤트 → 계정(다른 계정 줄 거르기, docs/ai/net3b-cases.md). OS를 부르지 않는다(테스트할 수 있게).
//! - 결정 D-B1 실측 전 규칙 (라): **계정을 확인한 줄만** 보낸다. 프로세스 → 계정은 `learn`으로만 배운다(출처는 NET-3d — 관리자 실측 NET-1c 뒤).
//!   이 노드에서 확인되는 것은 PID 0·4(커널)뿐이다. 모르면 보내지 않고 센다(D-B2 (가)).
//! - 이벤트의 주인 PID: Kernel-Network는 내용의 `PID`(머리 PID는 4 등 — B3), DNS-Client는 **머리 PID**(가짜를 쓴 프로그램 — NET-1 E729),
//!   Kernel-Process는 내용의 `ProcessID`(머리는 부모).
//! - 시각(`ts`, ETW 머리 시각)으로 PID 재사용을 가린다(B6): 배운 프로세스가 생기기 전 시각의 이벤트는 그 계정이 아니다.
//!   새 시작 이벤트는 그 PID의 옛 계정을 지우고(끝을 놓쳐도 — B6 ⓑ), 끝 이벤트는 보낸 뒤 지운다(늦은 이벤트는 모름 — 버림).
//! - "시스템"은 SID로만(D-B3 (나)): S-1-5-18·19·20, 서비스 가상 계정 S-1-5-80-*, IIS S-1-5-82-*, DWM S-1-5-90-*, UMFD S-1-5-96-*. 세션 0으로는 판정하지 않는다(B8).
use crate::core::netconn::{kn_conn, RawEvent};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::net::IpAddr;

pub const KN: &str = "Microsoft-Windows-Kernel-Network";
pub const DNS: &str = "Microsoft-Windows-DNS-Client";
pub const KP: &str = "Microsoft-Windows-Kernel-Process";
/// 기억하는 PID → 계정 수 상한(넘으면 오래 배운 것부터 지움 → 모름 — B7)
pub const MAX_PIDS: usize = 16_384;
/// [NET-16] 기억하는 "보낸 TCP 연결" 열쇠 수 상한(넘으면 오래된 것부터 — 밀린 연결의 끊김은 안 보냄, D-K1 (다))
pub const MAX_CONN_KEYS: usize = 16_384;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Owner {
    /// 시스템 서비스·커널 — 신원 있는 모든 앱에(D2 (나))
    System,
    /// 그 계정(SID 글자)의 앱에만
    Account(String),
}

/// SID 글자 → 시스템인지 계정인지(D-B3 (나))
pub fn owner_of_sid(sid: &str) -> Owner {
    let system = matches!(sid, "S-1-5-18" | "S-1-5-19" | "S-1-5-20")
        || ["S-1-5-80-", "S-1-5-82-", "S-1-5-90-", "S-1-5-96-"].iter().any(|p| {
            sid.strip_prefix(p).is_some_and(|rest| !rest.is_empty() && rest.split('-').all(|x| !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit())))
        });
    if system {
        Owner::System
    } else {
        Owner::Account(sid.to_string())
    }
}

#[derive(Debug, Clone)]
struct Entry {
    owner: Owner,
    /// 이 시각부터의 이벤트만 이 계정
    since: i64,
    /// 배운 차례(오래된 것부터 지울 때 — 같은 PID를 다시 배우면 새 차례)
    seq: u64,
}

/// [NET-16] 보낸 TCP 연결의 열쇠: PID·그 PID를 배운 차례(PID 0·4는 0)·상대 주소·두 포트
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct ConnKey {
    pid: u32,
    seq: u64,
    addr: IpAddr,
    dport: u16,
    sport: u16,
}

#[derive(Default)]
pub struct Owners {
    map: HashMap<u32, Entry>,
    order: VecDeque<(u32, u64)>,
    seq: u64,
    unknown: u64,
    /// [NET-16] 그 주인에게 보낸 TCP 열기·데이터 이벤트의 열쇠 → 주인(끊김 13·29는 여기 있을 때만 — D-K1 (다))
    conns: HashMap<ConnKey, Owner>,
    conn_order: VecDeque<ConnKey>,
}

impl Owners {
    pub fn new() -> Owners {
        Owners::default()
    }

    /// PID `pid`는 시각 `since`부터 계정 `sid`의 프로세스다
    pub fn learn(&mut self, pid: u32, sid: &str, since: i64) {
        self.seq += 1;
        let seq = self.seq;
        self.map.insert(pid, Entry { owner: owner_of_sid(sid), since, seq });
        self.order.push_back((pid, seq));
        while self.map.len() > MAX_PIDS {
            let Some((p, s)) = self.order.pop_front() else { break };
            if self.map.get(&p).is_some_and(|e| e.seq == s) {
                self.map.remove(&p);
            }
        }
        // 지워진 차례 기록이 쌓이지 않게
        if self.order.len() > MAX_PIDS * 2 {
            let map = &self.map;
            self.order.retain(|(p, s)| map.get(p).is_some_and(|e| e.seq == *s));
        }
    }

    /// [NET-3g] 그 PID의 기억을 지운다(새 프로세스 — 다시 배워야 함)
    pub fn forget(&mut self, pid: u32) {
        self.map.remove(&pid);
    }

    /// [NET-3g] 시각 `ts`에 그 PID의 계정(셈하지 않음)
    pub fn owner_at(&self, pid: u32, ts: i64) -> Option<Owner> {
        self.owner(pid, ts)
    }

    /// [NET-3g] 기억을 모두 버린다(놓친 뒤 — D-U3). 계정 모름 수는 그대로
    pub fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
        self.conns.clear();
        self.conn_order.clear();
    }

    fn owner(&self, pid: u32, ts: i64) -> Option<Owner> {
        if pid == 0 || pid == 4 {
            return Some(Owner::System);
        }
        let e = self.map.get(&pid)?;
        (ts >= e.since).then(|| e.owner.clone())
    }

    /// 이벤트 하나를 보낼 계정(None = 보내지 않음). 아는 공급자의 이벤트를 못 보내면 "계정 모름"으로 센다
    pub fn route(&mut self, ev: &RawEvent, ts: i64) -> Option<Owner> {
        if ev.provider == KN && matches!(ev.id, 13 | 29) {
            // [NET-16] 끊김: 그 주인에게 이미 보낸 연결일 때만 그 주인에게, 못 보내도 모름에 안 셈(D-K1 (다)·D-K2 (다))
            return self.close(ev, ts);
        }
        let num = |k: &str| ev.data.get(k).and_then(|v| v.parse::<u32>().ok());
        let got = match ev.provider.as_str() {
            KN => {
                let o = num("PID").and_then(|p| self.owner(p, ts));
                if let (Some(o), Some(v6)) = (&o, tcp_family(ev.id)) {
                    self.remember(ev, v6, ts, o.clone());
                }
                o
            }
            DNS => self.owner(ev.header_pid, ts),
            KP => match num("ProcessID") {
                None => None,
                Some(pid) if ev.id == 1 => {
                    // 새 프로세스: 옛 계정을 지운다(다시 배워야 함)
                    if pid != 0 && pid != 4 {
                        self.map.remove(&pid);
                    }
                    self.owner(pid, ts)
                }
                Some(pid) => {
                    let o = self.owner(pid, ts);
                    if ev.id == 2 && pid != 0 && pid != 4 {
                        self.map.remove(&pid);
                    }
                    o
                }
            },
            _ => return None,
        };
        if got.is_none() {
            self.unknown = self.unknown.saturating_add(1);
        }
        got
    }

    /// 계정을 몰라 보내지 않은 이벤트 수
    pub fn unknown(&self) -> u64 {
        self.unknown
    }

    // [NET-16] 시각 ts에 그 PID를 배운 차례(PID 0·4는 0, 모르면 None)
    fn generation(&self, pid: u32, ts: i64) -> Option<u64> {
        if pid == 0 || pid == 4 {
            return Some(0);
        }
        self.map.get(&pid).filter(|e| ts >= e.since).map(|e| e.seq)
    }

    fn conn_key(&self, ev: &RawEvent, v6: bool, ts: i64) -> Option<ConnKey> {
        let (pid, addr, dport, sport) = kn_conn(ev, v6)?;
        let seq = self.generation(pid, ts)?;
        Some(ConnKey { pid, seq, addr, dport, sport })
    }

    // [NET-16] 보낸 TCP 연결의 열쇠를 기억(상한 — 오래된 것부터)
    fn remember(&mut self, ev: &RawEvent, v6: bool, ts: i64, owner: Owner) {
        let Some(key) = self.conn_key(ev, v6, ts) else { return };
        if self.conns.contains_key(&key) {
            return;
        }
        self.conns.insert(key.clone(), owner);
        self.conn_order.push_back(key);
        while self.conns.len() > MAX_CONN_KEYS {
            let Some(old) = self.conn_order.pop_front() else { break };
            self.conns.remove(&old);
        }
        // 끊김으로 지운 열쇠의 차례 기록이 쌓이지 않게
        if self.conn_order.len() > MAX_CONN_KEYS * 2 {
            let conns = &self.conns;
            self.conn_order.retain(|k| conns.contains_key(k));
        }
    }

    // [NET-16] 끊김 13·29: 같은 열쇠(같은 PID·같은 차례)를 보낸 주인에게만, 보낸 뒤 열쇠를 지움
    fn close(&mut self, ev: &RawEvent, ts: i64) -> Option<Owner> {
        let key = self.conn_key(ev, ev.id == 29, ts)?;
        self.conns.remove(&key)
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }
}

// [NET-16] TCP 열기·데이터 이벤트의 주소 꼴(false = IPv4, true = IPv6), 그 밖은 None
fn tcp_family(id: u32) -> Option<bool> {
    match id {
        10 | 11 | 12 => Some(false),
        26 | 27 | 28 => Some(true),
        _ => None,
    }
}

/// 보내는 이벤트·칸 목록(B12·B15 — [NET-16] 끊김 13·29 더함, 칸은 같은 6칸). 목록 밖 공급자·Id면 None, 칸은 netconn이 쓰는 것만 남긴다
pub fn keep_fields(provider: &str, id: u32, mut data: BTreeMap<String, String>) -> Option<BTreeMap<String, String>> {
    let keep: &[&str] = match provider {
        KN if matches!(id, 10 | 11 | 12 | 13 | 26 | 27 | 28 | 29 | 42 | 43 | 58 | 59) => &["PID", "size", "daddr", "saddr", "dport", "sport"],
        DNS if id == 3008 => &["QueryName", "QueryResults"],
        KP if id == 1 || id == 2 => &["ProcessID", "ImageName"],
        _ => return None,
    };
    data.retain(|k, _| keep.contains(&k.as_str()));
    Some(data)
}

/// 이 실행의 ETW 세션 이름(실행마다 새 꼬리 — 남의 세션과 겹치지 않게, 디버그는 앞머리 따로 — B22)
/// 릴리스 빌드는 debug 값과 상관없이 늘 릴리스 앞머리 — 디버그 앞머리 글자가 설치 묶음의 수집기에 들어가지 않게(net5-cases I30)
pub fn trace_name(debug: bool, pid: u32, nonce: u32) -> String {
    let head = if debug && cfg!(debug_assertions) { "sumun-collector-dbg" } else { "sumun-collector" };
    format!("{head}-{pid}-{nonce:08x}")
}

/// 놓친 이벤트 수(ETW 세션 통계)·계정 모름 수 — 계정 정보 없이 모든 앱에(B14)
pub fn status_line(lost: u64, unowned: u64) -> String {
    format!(r#"{{"lost":{lost},"unowned":{unowned}}}"#)
}

/// 실제 수집을 시작하지 못했을 때 붙은 앱에 보내는 고정 줄(code = Windows 오류 번호 — B21)
pub fn start_failed_line(code: u32) -> String {
    format!(r#"{{"collector_error":"start","code":{code}}}"#)
}
