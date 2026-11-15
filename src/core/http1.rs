//! [CORE-2] HTTP/1.1 머리 해석과 몸 경계(사례 C5·C6·C15, 결정 Q10).
//! - 요청 머리: 64KiB·헤더 100개까지(넘으면 TooLarge → 431). 맨 LF 줄바꿈은 httparse가 통과시키므로 따로 표시한다.
//! - 요청 몸: Content-Length 하나(십진 1~19자리) 또는 Transfer-Encoding이 정확히 `chunked`. 둘 다·여러 개·그 밖 모양은 거절.
//! - chunked 몸은 받은 바이트 그대로 넘기면서 끝을 찾는다. 끝 뒤에 붙은 바이트는 넘기지 않는다.
//! - 응답 머리: 256KiB·헤더 1,000개까지. 서로 다른 Content-Length, CL+TE는 거절.
use std::io::{Read, Write};

pub(crate) const MAX_REQ_HEAD: usize = 64 * 1024;
pub(crate) const MAX_REQ_HEADERS: usize = 100;
pub(crate) const MAX_RESP_HEAD: usize = 256 * 1024;
pub(crate) const MAX_RESP_HEADERS: usize = 1000;

pub(crate) type Headers = Vec<(String, Vec<u8>)>;

pub(crate) enum Parsed<T> {
    Complete(T),
    Partial,
    TooLarge,
    Bad,
}

pub(crate) struct ReqHead {
    pub method: String,
    pub target: String,
    pub headers: Headers,
    /// 머리 길이(바이트)
    pub len: usize,
    /// CR 없이 LF만으로 끝난 줄이 있음
    pub bare_lf: bool,
}

pub(crate) struct RespHead {
    pub code: u16,
    /// 원래 상태 줄(줄바꿈 제외) — 상태 문구를 바꾸지 않고 넘긴다
    pub status_line: Vec<u8>,
    pub headers: Headers,
    pub len: usize,
}

fn owned(hs: &[httparse::Header<'_>]) -> Headers {
    hs.iter().map(|h| (h.name.to_string(), h.value.to_vec())).collect()
}

fn has_bare_lf(b: &[u8]) -> bool {
    b.iter().enumerate().any(|(i, &c)| c == b'\n' && (i == 0 || b[i - 1] != b'\r'))
}

pub(crate) fn parse_request(buf: &[u8]) -> Parsed<ReqHead> {
    let mut hs = vec![httparse::EMPTY_HEADER; MAX_REQ_HEADERS];
    let mut req = httparse::Request::new(&mut hs);
    match req.parse(buf) {
        Ok(httparse::Status::Complete(len)) if len > MAX_REQ_HEAD => Parsed::TooLarge,
        Ok(httparse::Status::Complete(len)) => Parsed::Complete(ReqHead {
            method: req.method.unwrap_or_default().to_string(),
            target: req.path.unwrap_or_default().to_string(),
            headers: owned(req.headers),
            len,
            bare_lf: has_bare_lf(&buf[..len]),
        }),
        Ok(httparse::Status::Partial) if buf.len() > MAX_REQ_HEAD => Parsed::TooLarge,
        Ok(httparse::Status::Partial) => Parsed::Partial,
        Err(httparse::Error::TooManyHeaders) => Parsed::TooLarge,
        Err(_) => Parsed::Bad,
    }
}

pub(crate) fn parse_response(buf: &[u8]) -> Parsed<RespHead> {
    let mut hs = vec![httparse::EMPTY_HEADER; MAX_RESP_HEADERS];
    let mut res = httparse::Response::new(&mut hs);
    match res.parse(buf) {
        Ok(httparse::Status::Complete(len)) if len > MAX_RESP_HEAD => Parsed::TooLarge,
        Ok(httparse::Status::Complete(len)) => {
            let end = buf.iter().position(|&c| c == b'\n').unwrap_or(0);
            let line = buf[..end].strip_suffix(b"\r").unwrap_or(&buf[..end]);
            Parsed::Complete(RespHead { code: res.code.unwrap_or(0), status_line: line.to_vec(), headers: owned(res.headers), len })
        }
        Ok(httparse::Status::Partial) if buf.len() > MAX_RESP_HEAD => Parsed::TooLarge,
        Ok(httparse::Status::Partial) => Parsed::Partial,
        Err(httparse::Error::TooManyHeaders) => Parsed::TooLarge,
        Err(_) => Parsed::Bad,
    }
}

pub(crate) fn values<'a>(headers: &'a Headers, name: &str) -> Vec<&'a [u8]> {
    headers.iter().filter(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_slice()).collect()
}

fn trim(v: &[u8]) -> &[u8] {
    let s = v.iter().position(|c| !matches!(c, b' ' | b'\t')).unwrap_or(v.len());
    let e = v.iter().rposition(|c| !matches!(c, b' ' | b'\t')).map_or(s, |i| i + 1);
    &v[s..e]
}

/// 십진 1~19자리만(+·-·0x·공백 섞임 거절)
fn decimal(v: &[u8]) -> Option<u64> {
    let d = trim(v);
    if d.is_empty() || d.len() > 19 || !d.iter().all(u8::is_ascii_digit) {
        return None;
    }
    std::str::from_utf8(d).ok()?.parse().ok()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReqBody {
    Length(u64),
    Chunked,
}

/// 요청 몸의 경계. Err면 400
pub(crate) fn request_body(headers: &Headers) -> Result<ReqBody, ()> {
    let cl = values(headers, "content-length");
    let te = values(headers, "transfer-encoding");
    if !te.is_empty() {
        if !cl.is_empty() || te.len() != 1 || !trim(te[0]).eq_ignore_ascii_case(b"chunked") {
            return Err(());
        }
        return Ok(ReqBody::Chunked);
    }
    match cl.as_slice() {
        [] => Ok(ReqBody::Length(0)),
        [v] => decimal(v).map(ReqBody::Length).ok_or(()),
        _ => Err(()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RespBody {
    None,
    Length(u64),
    /// 목적지가 연결을 닫을 때까지(목적지에는 Connection: close를 보냈다)
    UntilClose,
}

/// 최종 응답 몸의 경계. Err면 502
pub(crate) fn response_body(code: u16, head_request: bool, headers: &Headers) -> Result<RespBody, ()> {
    let cl = values(headers, "content-length");
    let te = values(headers, "transfer-encoding");
    if !cl.is_empty() && !te.is_empty() {
        return Err(());
    }
    let mut len = None;
    for v in &cl {
        let n = decimal(v).ok_or(())?;
        if len.is_some_and(|l| l != n) {
            return Err(());
        }
        len = Some(n);
    }
    if head_request || code == 204 || code == 304 {
        return Ok(RespBody::None);
    }
    if !te.is_empty() {
        return Ok(RespBody::UntilClose);
    }
    Ok(len.map_or(RespBody::UntilClose, RespBody::Length))
}

#[derive(Debug)]
pub(crate) enum CopyErr {
    /// chunked 모양이 틀림
    Bad,
    /// 읽기·쓰기 실패(연결 끊김, 시간 초과)
    Io,
}

// 이미 읽은 몫(pre) 다음에 src를 읽는다
struct Feed<'a, R> {
    buf: Vec<u8>,
    pos: usize,
    src: &'a mut R,
}

impl<R: Read> Feed<'_, R> {
    fn fill(&mut self) -> Result<(), CopyErr> {
        if self.pos < self.buf.len() {
            return Ok(());
        }
        let mut c = [0u8; 16 * 1024];
        match self.src.read(&mut c) {
            Ok(0) | Err(_) => Err(CopyErr::Io),
            Ok(n) => {
                self.buf.clear();
                self.buf.extend_from_slice(&c[..n]);
                self.pos = 0;
                Ok(())
            }
        }
    }

    // CRLF로 끝나는 줄 하나(최대 max 바이트, CRLF 제외)를 돌려준다
    fn line(&mut self, max: usize) -> Result<Vec<u8>, CopyErr> {
        let mut out = Vec::new();
        loop {
            self.fill()?;
            let b = self.buf[self.pos];
            self.pos += 1;
            out.push(b);
            if b == b'\n' {
                return match out.strip_suffix(b"\r\n") {
                    Some(l) => Ok(l.to_vec()),
                    None => Err(CopyErr::Bad),
                };
            }
            if out.len() > max + 1 {
                return Err(CopyErr::Bad);
            }
        }
    }

    fn copy<W: Write>(&mut self, mut n: u64, to: &mut W, data: &mut dyn FnMut(&[u8])) -> Result<(), CopyErr> {
        while n > 0 {
            self.fill()?;
            let k = (self.buf.len() - self.pos).min(usize::try_from(n).unwrap_or(usize::MAX));
            to.write_all(&self.buf[self.pos..self.pos + k]).map_err(|_| CopyErr::Io)?;
            data(&self.buf[self.pos..self.pos + k]);
            self.pos += k;
            n -= k as u64;
        }
        Ok(())
    }
}

fn chunk_size(line: &[u8]) -> Option<u64> {
    let hex = line.split(|&c| c == b';').next().unwrap_or(line);
    if hex.is_empty() || hex.len() > 16 || !hex.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    u64::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()
}

const MAX_CHUNK_LINE: usize = 4096;
const MAX_TRAILERS: usize = 100;

/// chunked 몸을 그대로 넘긴다. 끝 청크와 트레일러 뒤의 바이트는 넘기지 않고 버린다(C6).
/// [CORE-5c] 넘긴 청크의 데이터(크기 줄·트레일러 뺀 것)를 `data`로도 준다(N6 — 기록용).
pub(crate) fn copy_chunked<R: Read, W: Write>(pre: &[u8], from: &mut R, to: &mut W, data: &mut dyn FnMut(&[u8])) -> Result<(), CopyErr> {
    let mut f = Feed { buf: pre.to_vec(), pos: 0, src: from };
    let put = |to: &mut W, b: &[u8]| to.write_all(b).map_err(|_| CopyErr::Io);
    loop {
        let line = f.line(MAX_CHUNK_LINE)?;
        let size = chunk_size(&line).ok_or(CopyErr::Bad)?;
        put(to, &line)?;
        put(to, b"\r\n")?;
        if size == 0 {
            for _ in 0..=MAX_TRAILERS {
                let t = f.line(MAX_CHUNK_LINE)?;
                put(to, &t)?;
                put(to, b"\r\n")?;
                if t.is_empty() {
                    return Ok(());
                }
            }
            return Err(CopyErr::Bad);
        }
        f.copy(size, to, data)?;
        if !f.line(0)?.is_empty() {
            return Err(CopyErr::Bad);
        }
        put(to, b"\r\n")?;
    }
}
