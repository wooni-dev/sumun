// [NET-3b] ETW 내용 바이트 → 글자 칸(사례 docs/ai/net3b-cases.md B11, net-cases N25·N26·N27).
// 설명(Prop)은 TDH가 OS manifest에서 주므로 믿고, 바이트는 가짜 DNS-Client 이벤트처럼 아무 값이 올 수 있다고 본다.
// 시험 주소는 문서용(192.0.2.x·2001:db8::)만(N40). 구현 전 stub(decode = 빈 표)에서는 단언으로 실패한다(O2).
use std::collections::BTreeMap;
use sumun::core::etw_decode::{decode, in_type, InType, Len, Prop, MAX_BINARY, MAX_TEXT};
use sumun::core::netconn::{Limits, Proto, RawEvent, Table};

fn u16le(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}
fn u16z(s: &str) -> Vec<u8> {
    let mut v = u16le(s);
    v.extend_from_slice(&[0, 0]);
    v
}
// Kernel-Network IPv4 보냄(10)의 앞 칸(manifest 순서 — PID·size·daddr·saddr·dport·sport)
fn kn4_props() -> Vec<Prop> {
    vec![
        Prop::new("PID", InType::U32, Len::Natural),
        Prop::new("size", InType::U32, Len::Natural),
        Prop::new("daddr", InType::U32, Len::Natural),
        Prop::new("saddr", InType::U32, Len::Natural),
        Prop::new("dport", InType::U16, Len::Natural),
        Prop::new("sport", InType::U16, Len::Natural),
    ]
}
fn kn4_bytes(pid: u32, size: u32, daddr: [u8; 4], dport: u16) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&pid.to_le_bytes());
    b.extend_from_slice(&size.to_le_bytes());
    b.extend_from_slice(&daddr); // 네트워크 순서 그대로 — 십진으로 읽으면 첫 바이트가 낮은 자리(net0 실측 꼴)
    b.extend_from_slice(&[192, 0, 2, 200]);
    b.extend_from_slice(&dport.to_be_bytes()); // 네트워크 순서 — 읽은 u16은 바이트가 뒤집힘
    b.extend_from_slice(&50000u16.to_be_bytes());
    b
}
fn map(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

#[test]
fn d1_kernel_network_ipv4_matches_netconn_form() {
    let m = decode(&kn4_props(), &kn4_bytes(5100, 1234, [192, 0, 2, 30], 80), 8);
    assert_eq!(m.get("PID").map(String::as_str), Some("5100"), "PID 십진: {m:?}");
    assert_eq!(m.get("size").map(String::as_str), Some("1234"));
    assert_eq!(m.get("daddr").map(String::as_str), Some(u32::from_le_bytes([192, 0, 2, 30]).to_string().as_str()), "IPv4는 원래 숫자 그대로");
    assert_eq!(m.get("dport").map(String::as_str), Some(80u16.swap_bytes().to_string().as_str()), "포트는 원래 숫자 그대로(뒤집힘)");
    assert_eq!(m.len(), 6);
    // 끝에서 끝까지: netconn이 같은 줄로 읽는다
    let mut t = Table::new(Limits::default());
    t.push(&RawEvent { provider: "Microsoft-Windows-Kernel-Network".into(), id: 10, header_pid: 4, data: m });
    let rows = t.conns();
    assert_eq!(rows.len(), 1, "netconn 줄 1개: {rows:?}");
    assert_eq!((rows[0].pid, rows[0].proto, rows[0].addr.to_string(), rows[0].port, rows[0].sent), (5100, Proto::Tcp, "192.0.2.30".into(), 80, 1234));
}

#[test]
fn d2_ipv6_binary_and_strings() {
    let props = vec![
        Prop::new("PID", InType::U32, Len::Natural),
        Prop::new("size", InType::U32, Len::Natural),
        Prop::new("daddr", InType::Binary, Len::Fixed(16)),
        Prop::new("QueryName", InType::Utf16, Len::Natural),
        Prop::new("QueryResults", InType::Utf16, Len::Natural),
    ];
    let mut b = Vec::new();
    b.extend_from_slice(&7u32.to_le_bytes());
    b.extend_from_slice(&9u32.to_le_bytes());
    b.extend_from_slice(&[0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xab, 0xcd]);
    b.extend(u16z("Example.COM."));
    b.extend(u16z("192.0.2.5;2001:db8::1;"));
    let m = decode(&props, &b, 8);
    assert_eq!(
        m,
        map(&[("PID", "7"), ("size", "9"), ("daddr", "20010DB800000000000000000000ABCD"), ("QueryName", "Example.COM."), ("QueryResults", "192.0.2.5;2001:db8::1;")]),
        "바이너리는 대문자 16진, 글자는 NUL 앞까지"
    );
}

#[test]
fn d3_other_scalar_types() {
    let props = vec![
        Prop::new("i8", InType::I8, Len::Natural),
        Prop::new("i16", InType::I16, Len::Natural),
        Prop::new("i32", InType::I32, Len::Natural),
        Prop::new("i64", InType::I64, Len::Natural),
        Prop::new("u64", InType::U64, Len::Natural),
        Prop::new("b", InType::Bool, Len::Natural),
        Prop::new("h32", InType::HexU32, Len::Natural),
        Prop::new("p", InType::Pointer, Len::Natural),
        Prop::new("g", InType::Guid, Len::Natural),
        Prop::new("a", InType::Ansi, Len::Natural),
        Prop::new("ft", InType::FileTime, Len::Natural),
    ];
    let mut b = vec![0xff];
    b.extend_from_slice(&(-2i16).to_le_bytes());
    b.extend_from_slice(&(-3i32).to_le_bytes());
    b.extend_from_slice(&(-4i64).to_le_bytes());
    b.extend_from_slice(&u64::MAX.to_le_bytes());
    b.extend_from_slice(&1u32.to_le_bytes());
    b.extend_from_slice(&0xABCu32.to_le_bytes());
    b.extend_from_slice(&0x1234u32.to_le_bytes()); // 32비트 이벤트의 포인터
    b.extend_from_slice(&[0x49, 0x2a, 0xd4, 0x7d, 0x29, 0x53, 0x32, 0x48, 0x8d, 0xfd, 0x43, 0xd9, 0x79, 0x15, 0x3a, 0x88]);
    b.extend_from_slice(b"curl\0");
    b.extend_from_slice(&5u64.to_le_bytes());
    let m = decode(&props, &b, 4);
    assert_eq!(
        m,
        map(&[
            ("i8", "-1"),
            ("i16", "-2"),
            ("i32", "-3"),
            ("i64", "-4"),
            ("u64", "18446744073709551615"),
            ("b", "true"),
            ("h32", "0xABC"),
            ("p", "0x1234"),
            ("g", "{7DD42A49-5329-4832-8DFD-43D979153A88}"),
            ("a", "curl"),
            ("ft", "5"),
        ])
    );
    // TDH 형 번호
    assert_eq!((in_type(1), in_type(8), in_type(14), in_type(6), in_type(300)), (InType::Utf16, InType::U32, InType::Binary, InType::U16, InType::Other(300)));
}

#[test]
fn d4_every_truncation_keeps_only_whole_leading_fields() {
    let full_props = vec![
        Prop::new("PID", InType::U32, Len::Natural),
        Prop::new("QueryName", InType::Utf16, Len::Natural),
        Prop::new("QueryResults", InType::Utf16, Len::Natural),
    ];
    let mut b = 4242u32.to_le_bytes().to_vec();
    b.extend(u16z("a.example"));
    b.extend(u16z("192.0.2.9;"));
    let full = decode(&full_props, &b, 8);
    assert_eq!(full.len(), 3, "긍정 전제: 다 있으면 세 칸 — {full:?}");
    let order = ["PID", "QueryName", "QueryResults"];
    for cut in 0..b.len() {
        let m = decode(&full_props, &b[..cut], 8);
        // 남은 칸은 앞에서부터 이어진 것만, 값은 온전한 것과 같다(반쪽 값 0)
        let n = m.len();
        assert!(n < 3, "자른 길이 {cut}: 마지막 칸은 온전하지 않음 — {m:?}");
        for (i, k) in order.iter().enumerate() {
            assert_eq!(m.contains_key(*k), i < n, "자른 길이 {cut}: 앞 칸만 — {m:?}");
            if i < n {
                assert_eq!(m.get(*k), full.get(*k), "자른 길이 {cut}: {k} 값이 온전함");
            }
        }
    }
}

#[test]
fn d5_hostile_lengths_and_text() {
    // 끝 NUL 없는 글자 → 그 칸부터 버림(앞 칸은 남김)
    let p = vec![Prop::new("PID", InType::U32, Len::Natural), Prop::new("QueryName", InType::Utf16, Len::Natural)];
    let mut b = 1u32.to_le_bytes().to_vec();
    b.extend(u16le("no-terminator"));
    assert_eq!(decode(&p, &b, 8), map(&[("PID", "1")]), "끝 NUL 없는 글자는 버림");
    // 상한 넘는 글자 → 그 칸과 뒤 칸 버림
    let p3 = vec![
        Prop::new("PID", InType::U32, Len::Natural),
        Prop::new("QueryName", InType::Utf16, Len::Natural),
        Prop::new("QueryResults", InType::Utf16, Len::Natural),
    ];
    let mut b = 2u32.to_le_bytes().to_vec();
    b.extend(u16z(&"x".repeat(MAX_TEXT + 1)));
    b.extend(u16z("192.0.2.1;"));
    assert_eq!(decode(&p3, &b, 8), map(&[("PID", "2")]), "MAX_TEXT 넘는 글자는 그 칸부터 버림");
    let mut b = 2u32.to_le_bytes().to_vec();
    b.extend(u16z(&"x".repeat(MAX_TEXT)));
    b.extend(u16z("192.0.2.1;"));
    assert_eq!(decode(&p3, &b, 8).len(), 3, "긍정 전제: MAX_TEXT 글자는 받음");
    // 앞 칸이 준 길이가 거대함 → 버림(할당·범위 밖 읽기 0)
    let pl = vec![Prop::new("n", InType::U32, Len::Natural), Prop::new("blob", InType::Binary, Len::FromProp(0)), Prop::new("s", InType::Utf16, Len::FromProp(0))];
    let mut b = u32::MAX.to_le_bytes().to_vec();
    b.extend_from_slice(&[1, 2, 3]);
    assert_eq!(decode(&pl, &b, 8), map(&[("n", "4294967295")]));
    let mut b = ((MAX_BINARY + 1) as u32).to_le_bytes().to_vec();
    b.extend(vec![0u8; MAX_BINARY + 1]);
    assert_eq!(decode(&pl, &b, 8).len(), 1, "MAX_BINARY 넘는 바이너리는 버림");
    let mut b = 2u32.to_le_bytes().to_vec();
    b.extend_from_slice(&[0xAA, 0xBB]);
    b.extend(u16le("hi"));
    assert_eq!(decode(&pl, &b, 8), map(&[("n", "2"), ("blob", "AABB"), ("s", "hi")]), "긍정 전제: 앞 칸 길이로 읽음");
    // 길이 칸 번호가 숫자 칸이 아님(글자) → 버림
    let pbad = vec![Prop::new("s", InType::Utf16, Len::Natural), Prop::new("blob", InType::Binary, Len::FromProp(0))];
    let mut b = u16z("3");
    b.extend_from_slice(&[1, 2, 3]);
    assert_eq!(decode(&pbad, &b, 8), map(&[("s", "3")]), "글자 칸을 길이로 쓰지 않음");
    // 길이 칸 번호가 자기 뒤 → 버림
    let pfwd = vec![Prop::new("blob", InType::Binary, Len::FromProp(1)), Prop::new("n", InType::U32, Len::Natural)];
    let none = decode(&pfwd, &[1, 0, 0, 0, 1, 0, 0, 0], 8);
    let pos = decode(&[Prop::new("n", InType::U32, Len::Natural)], &[1, 0, 0, 0], 8);
    assert_eq!(pos, map(&[("n", "1")]), "긍정 전제: 숫자 칸 하나는 읽음");
    assert!(none.is_empty(), "뒤 칸을 길이로 쓰지 않음");
    // 길이 없는 바이너리·모르는 형 → 그 칸부터 버림
    let po = vec![Prop::new("PID", InType::U32, Len::Natural), Prop::new("x", InType::Other(300), Len::Natural), Prop::new("y", InType::U32, Len::Natural)];
    assert_eq!(decode(&po, &[1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0], 8), map(&[("PID", "1")]));
    let pb = vec![Prop::new("PID", InType::U32, Len::Natural), Prop::new("x", InType::Binary, Len::Natural)];
    assert_eq!(decode(&pb, &[1, 0, 0, 0, 2, 0], 8), map(&[("PID", "1")]));
    // 포인터 크기가 4·8이 아님 → 버림
    let pp = vec![Prop::new("p", InType::Pointer, Len::Natural)];
    assert_eq!(decode(&pp, &[1, 0, 0, 0, 0, 0, 0, 0], 8), map(&[("p", "0x1")]), "긍정 전제: 64비트 포인터");
    assert!(decode(&pp, &[0; 16], 3).is_empty());
}

#[test]
fn d6_broken_utf16_and_controls_stay_in_one_value() {
    // 짝 없는 서로게이트는 대체 문자, 제어 문자·U+202E는 값 안에 그대로(화면이 숨은 문자로 보임 — N33). 줄 구분은 collector가 이스케이프
    let p = vec![Prop::new("QueryName", InType::Utf16, Len::Natural), Prop::new("QueryResults", InType::Utf16, Len::Natural)];
    let mut b: Vec<u8> = [0xD800u16, 0x41, 0x0A, 0x202E, 0x42].iter().flat_map(|u| u.to_le_bytes()).collect();
    b.extend_from_slice(&[0, 0]);
    b.extend(u16z("192.0.2.1;"));
    let m = decode(&p, &b, 8);
    assert_eq!(m.get("QueryName").map(String::as_str), Some("\u{FFFD}A\n\u{202E}B"), "{m:?}");
    assert_eq!(m.get("QueryResults").map(String::as_str), Some("192.0.2.1;"), "뒤 칸도 제자리");
    // 고정 길이 글자: 길이 안의 NUL 뒤는 버리고, 정해진 길이만큼 건너뜀
    let pf = vec![Prop::new("s", InType::Utf16, Len::Fixed(4)), Prop::new("n", InType::U16, Len::Natural)];
    let mut b = u16le("ab");
    b.extend_from_slice(&[0, 0, 0x63, 0]);
    b.extend_from_slice(&7u16.to_le_bytes());
    assert_eq!(decode(&pf, &b, 8), map(&[("s", "ab"), ("n", "7")]));
}
