//! [APP-1] 창으로 보내는 상세(DetailView). 헤더 값과 본문은 바이트 그대로 base64로 보낸다(Z19·N13 — 숫자 배열은 2~4배,
//! UTF-8로 바꾸면 latin1 바이트를 잃는다). 글자로 보일지 16진으로 보일지는 창이 정한다. 새 크레이트 없이 표준 base64(패딩 포함).
//! 가장 큰 기록 한 건(본문 각 1MiB, 머리 64KiB·256KiB)의 JSON이 4MiB 안에 든다(X10).
use serde::Serialize;

use super::capture::Body;
use super::flow::Detail;

#[derive(Serialize, Clone, Default)]
pub struct HeaderView {
    pub name: String,
    pub value_b64: String,
}

#[derive(Serialize, Clone, Default)]
pub struct BodyView {
    pub b64: String,
    pub total: u64,
    pub cut: bool,
    pub incomplete: bool,
    pub unparsed: bool,
}

#[derive(Serialize, Clone, Default)]
pub struct DetailView {
    pub req_headers: Vec<HeaderView>,
    pub resp_headers: Vec<HeaderView>,
    pub req: BodyView,
    pub resp: BodyView,
}

const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// 표준 base64(패딩 포함)
pub fn base64(b: &[u8]) -> String {
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(ABC[(n >> 18) as usize & 63] as char);
        out.push(ABC[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { ABC[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { ABC[n as usize & 63] as char } else { '=' });
    }
    out
}

fn headers(h: &[(String, Vec<u8>)]) -> Vec<HeaderView> {
    h.iter().map(|(n, v)| HeaderView { name: n.clone(), value_b64: base64(v) }).collect()
}

fn body(b: &Body) -> BodyView {
    BodyView { b64: base64(&b.kept), total: b.total, cut: b.cut, incomplete: b.incomplete, unparsed: b.unparsed }
}

pub fn view(d: &Detail) -> DetailView {
    DetailView { req_headers: headers(&d.req_headers), resp_headers: headers(&d.resp_headers), req: body(&d.req), resp: body(&d.resp) }
}
