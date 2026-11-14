// [CORE-3] 기록 갱신 (core3-cases.md T7, 결정 K6: 끝날 때 같은 줄에 크기·시간)
// rev = 기록이 바뀔 때마다 늘어나는 번호. 창은 changed_since(마지막으로 본 rev)로 새 줄과 바뀐 줄을 함께 받는다.
use sumun::core::flow::FlowLog;

#[test]
fn start_then_result_and_size_update_the_same_row() {
    let log = FlowLog::new();
    let id = log.start("CONNECT", "h.test:443");
    let first = log.changed_since(0);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].id, id);
    assert_eq!(first[0].method, "CONNECT");
    assert_eq!(first[0].url, "h.test:443");
    assert_eq!((first[0].status, first[0].error.clone(), first[0].up, first[0].down, first[0].ms), (None, None, None, None, None));
    let r1 = first[0].rev;
    assert!(r1 > 0);

    log.set_result(id, Some(200), None);
    let second = log.changed_since(r1);
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].id, id);
    assert_eq!(second[0].status, Some(200));
    let r2 = second[0].rev;
    assert!(r2 > r1);

    log.set_size(id, 5, 7, 12);
    let third = log.changed_since(r2);
    assert_eq!(third.len(), 1);
    assert_eq!((third[0].id, third[0].up, third[0].down, third[0].ms), (id, Some(5), Some(7), Some(12)));
    assert_eq!(third[0].status, Some(200));
    // 줄은 늘지 않는다
    assert_eq!(log.since(0).len(), 1);
    assert_eq!(log.changed_since(third[0].rev).len(), 0);
}

#[test]
fn changed_since_returns_new_and_updated_rows_once_in_rev_order() {
    let log = FlowLog::new();
    let a = log.push("GET", "http://a.test/", Some(200), None);
    let r_a = log.changed_since(0).first().map_or(0, |f| f.rev);
    assert!(r_a > 0);
    let b = log.start("CONNECT", "b.test:443");
    log.set_size(b, 1, 2, 3);
    let c = log.push("GET", "http://c.test/", None, Some("unreachable"));
    let got = log.changed_since(r_a);
    assert_eq!(got.iter().map(|f| f.id).collect::<Vec<_>>(), vec![b, c]);
    assert!(got[0].rev < got[1].rev);
    assert_eq!(got[0].up, Some(1));
    assert!(got.iter().all(|f| f.id != a));
}

#[test]
fn updates_to_unknown_ids_change_nothing() {
    let log = FlowLog::new();
    let id = log.start("CONNECT", "h.test:443");
    let rev = log.changed_since(0).first().map_or(0, |f| f.rev);
    assert!(rev > 0);
    log.set_result(id + 100, Some(500), Some("x"));
    log.set_size(id + 100, 1, 1, 1);
    assert_eq!(log.changed_since(rev).len(), 0);
    assert_eq!(log.since(0).len(), 1);
}
