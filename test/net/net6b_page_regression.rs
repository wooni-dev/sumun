// [NET-6b] 회귀(구현 전에도 통과해야 정상): 바뀐 것이 없을 때의 한 몫 크기(docs/ai/net6-cases.md V26)
// - 1만 줄을 다 받은 뒤 page(마지막 rev)는 줄 0·합계 0, JSON 1KiB 이하
// - 긍정 전제: 줄 하나의 크기가 바뀌면 그 줄만 온다
// 실패 메시지가 "assertion … failed"가 되도록 assert!(조건, 글) 대신 assert_eq!(조건, true, 글)을 쓴다.
use std::collections::BTreeMap;

use sumun::core::net_client_win::Sink;
use sumun::core::net_link::NetLink;
use sumun::core::netconn::RawEvent;

const KN: &str = "Microsoft-Windows-Kernel-Network";
const KP: &str = "Microsoft-Windows-Kernel-Process";

fn ev(provider: &str, id: u32, kv: &[(&str, String)]) -> RawEvent {
    let data: BTreeMap<String, String> = kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    RawEvent { provider: provider.into(), id, header_pid: 4, data }
}
fn kn(id: u32, pid: u32, n: u32, size: &str) -> RawEvent {
    let a = if n < 250 { [192, 0, 2, (n + 1) as u8] } else { [198, 51, 100, (1 + n % 250) as u8] };
    let addr = u32::from_le_bytes(a).to_string();
    let sport = 20000 + (n / 250) as u16;
    let be = |p: u16| p.swap_bytes().to_string();
    ev(KN, id, &[("PID", pid.to_string()), ("size", size.into()), ("daddr", addr), ("dport", be(80)), ("sport", be(sport))])
}

#[test]
fn v26_no_change_page_is_small() {
    let l = NetLink::new(|| false);
    for p in 0..20u32 {
        l.event(ev(KP, 1, &[("ProcessID", (30_000 + p).to_string()), ("ImageName", format!(r"\Device\HarddiskVolume9\Test\p{p}.exe"))]));
    }
    for i in 0..10_000u32 {
        l.event(kn(12, 30_000 + i % 20, i, "0"));
        l.event(kn(10, 30_000 + i % 20, i, "5"));
    }
    let mut after = 0;
    let mut got = 0;
    for _ in 0..1000 {
        let p = l.page(after);
        if p.rows.is_empty() {
            break;
        }
        got += p.rows.len();
        after = p.rows.iter().map(|r| r.rev).max().unwrap_or(after);
    }
    assert_eq!(got, 10_000, "긍정 전제: 1만 줄을 모두 받음");
    let idle = l.page(after);
    let bytes = serde_json::to_string(&idle).map(|s| s.len()).unwrap_or(usize::MAX);
    assert_eq!((idle.rows.len(), bytes <= 1024), (0, true), "바뀐 것 없는 몫: 줄 {}·{} 바이트", idle.rows.len(), bytes);
    l.event(kn(10, 30_000 + 7 % 20, 7, "9"));
    let one = l.page(after);
    assert_eq!(one.rows.iter().map(|r| (r.pid, r.sent.as_str())).collect::<Vec<_>>(), [(30_007, "14")], "긍정 전제: 바뀐 줄 하나만");
}
