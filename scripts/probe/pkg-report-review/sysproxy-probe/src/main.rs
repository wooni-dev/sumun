// [PKG 검토] sysproxy 판정 모양 확인. 출력: 입력 → targets, points_to(포트)
#[allow(dead_code)]
#[path = "../../../../../src/core/sysproxy.rs"]
mod sysproxy;
use sysproxy::*;

fn sp(enable: bool, server: &str, pac: &str) -> SysProxy {
    SysProxy { enable, server: server.into(), pac: pac.into(), conn: None, winhttp: None }
}

fn main() {
    let port = 8080;
    let cases: Vec<(&str, SysProxy)> = vec![
        ("기본", sp(true, "127.0.0.1:8080", "")),
        ("공백으로 나눈 scheme 목록", sp(true, "http=127.0.0.1:9 https=127.0.0.1:8080", "")),
        ("포트 없는 socks(WinINet 기본 1080 [추측])", sp(true, "socks=127.0.0.1", "")),
        ("포트 없는 http", sp(true, "http=127.0.0.1", "")),
        ("IPv6 영역 표기", sp(true, "[::1%1]:8080", "")),
        ("0.0.0.0", sp(true, "0.0.0.0:8080", "")),
        ("*.localhost", sp(true, "a.localhost:8080", "")),
        ("PAC file://", sp(false, "", "file:///C:/p.pac")),
        ("PAC http 루프백", sp(false, "", "http://127.0.0.1:8080/p.pac")),
        ("127.0.0.1 끝 점", sp(true, "127.0.0.1.:8080", "")),
        ("127.1", sp(true, "127.1:8080", "")),
        ("::ffff:7f00:1", sp(true, "[::ffff:7f00:1]:8080", "")),
        ("대문자 HTTP://", sp(true, "HTTP://LOCALHOST:8080/", "")),
        ("포트 앞 0", sp(true, "127.0.0.1:08080", "")),
    ];
    for (name, s) in cases {
        println!("{name:<40} targets={:?} points_to({port})={}", targets(&s), points_to(&s, port));
    }
    // 이진 값: 빈 프록시 칸 뒤 PAC만 + flags 0x4
    let mut b = vec![0x46, 0, 0, 0, 1, 0, 0, 0, 0x05, 0, 0, 0];
    b.extend_from_slice(&0u32.to_le_bytes());
    b.extend_from_slice(&0u32.to_le_bytes());
    let pac = b"http://localhost:8080/x.pac";
    b.extend_from_slice(&(pac.len() as u32).to_le_bytes());
    b.extend_from_slice(pac);
    let conn = parse_conn(&b);
    let s = SysProxy { conn, ..Default::default() };
    println!("{:<40} targets={:?} points_to({port})={}", "이진 값 PAC(flags 5)", targets(&s), points_to(&s, port));
}
