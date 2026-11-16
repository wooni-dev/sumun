//! [APP-2] 압축 풀어 보기(결정 Z3 (가) — 웹뷰는 br을 못 푼다 [확인됨: app-cases]).
//! Content-Encoding(여러 줄·쉼표 목록)은 적힌 순서로 씌운 것이라 뒤에서부터 푼다. `x-gzip` = gzip, `identity`는 건너뛴다.
//! 단계마다 결과는 1,048,576B까지(N5·X12 — 폭탄이 메모리를 채우지 않게). 4단계를 넘거나 모르는 방식(zstd 포함 — C 빌드가 필요해 넣지 않음)은
//! 풀지 않는다. 잘린 본문은 푼 앞부분을 돌려준다.
//! gzip 머리는 직접 읽고(RFC 1952), 본문은 flate2의 저수준 Decompress로 푼다 — 끝(StreamEnd)과 "입력이 모자람"을 구별하려고.
use brotli_decompressor::{BrotliDecompressStream, BrotliResult, BrotliState, StandardAlloc};
use flate2::{Crc, Decompress, FlushDecompress, Status};

pub const DECODE_LIMIT: usize = 1024 * 1024;
const MAX_LAYERS: usize = 4;
const CHUNK: usize = 32 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// 풀 것 없음(Content-Encoding 없음·identity뿐)
    None,
    Done,
    /// 1MiB에서 멈춤
    Limit,
    /// 잘려서 끝까지 못 품(앞부분은 돌려줌)
    Truncated,
    /// 형식이 맞지 않음
    Error,
    /// 모르는 방식·단계가 너무 많음
    Unsupported,
}

impl Outcome {
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::None => "none",
            Outcome::Done => "done",
            Outcome::Limit => "limit",
            Outcome::Truncated => "truncated",
            Outcome::Error => "error",
            Outcome::Unsupported => "unsupported",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Decoded {
    pub bytes: Vec<u8>,
    pub outcome: Outcome,
}

#[derive(Clone, Copy)]
enum Enc {
    Gzip,
    Deflate,
    Br,
}

/// 씌운 순서대로. 모르는 값이 하나라도 있으면 Err
fn encodings(headers: &[(String, Vec<u8>)]) -> Result<Vec<Enc>, ()> {
    let mut out = Vec::new();
    for (n, v) in headers {
        if !n.eq_ignore_ascii_case("content-encoding") {
            continue;
        }
        for part in v.split(|&b| b == b',') {
            let t = part.trim_ascii().to_ascii_lowercase();
            match t.as_slice() {
                b"" | b"identity" => {}
                b"gzip" | b"x-gzip" => out.push(Enc::Gzip),
                b"deflate" => out.push(Enc::Deflate),
                b"br" => out.push(Enc::Br),
                _ => return Err(()),
            }
        }
    }
    Ok(out)
}

pub fn decompress(headers: &[(String, Vec<u8>)], body: &[u8]) -> Decoded {
    let unsupported = Decoded { bytes: Vec::new(), outcome: Outcome::Unsupported };
    let encs = match encodings(headers) {
        Ok(e) => e,
        Err(()) => return unsupported,
    };
    if encs.is_empty() {
        return Decoded { bytes: Vec::new(), outcome: Outcome::None };
    }
    if encs.len() > MAX_LAYERS {
        return unsupported;
    }
    let mut data: Vec<u8> = Vec::new();
    let mut outcome = Outcome::Done;
    for (i, enc) in encs.iter().rev().enumerate() {
        let input: &[u8] = if i == 0 { body } else { &data };
        let (bytes, oc) = match enc {
            Enc::Gzip => gzip(input),
            Enc::Deflate => deflate(input),
            Enc::Br => br(input),
        };
        data = bytes;
        match oc {
            Outcome::Error => return Decoded { bytes: data, outcome: Outcome::Error },
            Outcome::Limit => outcome = Outcome::Limit,
            // 앞 단계에서 1MiB로 자른 탓에 모자란 것이면 "1MiB에서 멈춤"을 그대로 둔다
            Outcome::Truncated if outcome != Outcome::Limit => outcome = Outcome::Truncated,
            _ => {}
        }
    }
    Decoded { bytes: data, outcome }
}

/// out에 덧붙이며 푼다. 돌려주는 값 = (쓴 입력 바이트, 결과). out이 1MiB를 넘으면 잘라 Limit
fn inflate(input: &[u8], zlib: bool, out: &mut Vec<u8>) -> (usize, Outcome) {
    let mut d = Decompress::new(zlib);
    let mut buf = vec![0u8; CHUNK];
    loop {
        let in_before = d.total_in() as usize;
        let out_before = d.total_out();
        let st = d.decompress(&input[in_before.min(input.len())..], &mut buf, FlushDecompress::None);
        let produced = (d.total_out() - out_before) as usize;
        out.extend_from_slice(&buf[..produced]);
        let used = d.total_in() as usize;
        if out.len() > DECODE_LIMIT {
            out.truncate(DECODE_LIMIT);
            return (used, Outcome::Limit);
        }
        match st {
            Err(_) => return (used, Outcome::Error),
            Ok(Status::StreamEnd) => return (used, Outcome::Done),
            Ok(_) => {
                if produced == 0 && used == in_before {
                    return (used, if used >= input.len() { Outcome::Truncated } else { Outcome::Error });
                }
            }
        }
    }
}

enum Head {
    Len(usize),
    Short,
    Bad,
}

/// RFC 1952 머리 길이
fn gzip_head(b: &[u8]) -> Head {
    if b.len() < 2 {
        return Head::Short;
    }
    if b[0] != 0x1f || b[1] != 0x8b {
        return Head::Bad;
    }
    if b.len() < 10 {
        return Head::Short;
    }
    let flg = b[3];
    if b[2] != 8 || flg & 0xe0 != 0 {
        return Head::Bad;
    }
    let mut p = 10;
    if flg & 0x04 != 0 {
        if b.len() < p + 2 {
            return Head::Short;
        }
        p += 2 + (b[p] as usize | (b[p + 1] as usize) << 8);
    }
    for bit in [0x08, 0x10] {
        if flg & bit != 0 {
            match b.get(p..).and_then(|r| r.iter().position(|&c| c == 0)) {
                Some(z) => p += z + 1,
                None => return Head::Short,
            }
        }
    }
    if flg & 0x02 != 0 {
        p += 2;
    }
    if b.len() < p {
        return Head::Short;
    }
    Head::Len(p)
}

/// 이어 붙은 멤버도 푼다. 꼬리의 CRC32·길이를 확인한다
fn gzip(input: &[u8]) -> (Vec<u8>, Outcome) {
    let mut out = Vec::new();
    let mut pos = 0;
    loop {
        match gzip_head(&input[pos..]) {
            Head::Len(n) => pos += n,
            Head::Short => return (out, Outcome::Truncated),
            Head::Bad => return (out, Outcome::Error),
        }
        let start = out.len();
        let (used, oc) = inflate(&input[pos..], false, &mut out);
        if oc != Outcome::Done {
            return (out, oc);
        }
        pos += used;
        let Some(tail) = input.get(pos..pos + 8) else { return (out, Outcome::Truncated) };
        let mut crc = Crc::new();
        crc.update(&out[start..]);
        let want_crc = u32::from_le_bytes([tail[0], tail[1], tail[2], tail[3]]);
        let want_len = u32::from_le_bytes([tail[4], tail[5], tail[6], tail[7]]);
        if crc.sum() != want_crc || crc.amount() != want_len {
            return (out, Outcome::Error);
        }
        pos += 8;
        // 다음 멤버가 없으면 끝(뒤에 붙은 다른 바이트는 무시)
        if !input[pos..].starts_with(&[0x1f, 0x8b]) {
            return (out, Outcome::Done);
        }
    }
}

/// HTTP deflate는 zlib 형식이지만 날 deflate를 보내는 서버도 있다 — zlib 머리가 맞을 때만 zlib
fn deflate(input: &[u8]) -> (Vec<u8>, Outcome) {
    let zlib = input.len() >= 2 && input[0] & 0x0f == 8 && input[0] >> 4 <= 7 && ((input[0] as u16) << 8 | input[1] as u16) % 31 == 0;
    let mut out = Vec::new();
    let (_, oc) = inflate(input, zlib, &mut out);
    (out, oc)
}

/// 저수준 BrotliDecompressStream — 읽기 래퍼(Decompressor)는 잘림과 형식 오류를 똑같이 InvalidData로 돌려줘 구별할 수 없다
/// [확인됨: brotli-decompressor 6.3.1 reader.rs]. 입력을 한 번에 다 주므로 NeedsMoreInput = 잘림
fn br(input: &[u8]) -> (Vec<u8>, Outcome) {
    let mut st = BrotliState::new(StandardAlloc::default(), StandardAlloc::default(), StandardAlloc::default());
    let mut out = Vec::new();
    let mut buf = vec![0u8; CHUNK];
    let mut avail_in = input.len();
    let mut in_off = 0;
    let mut total = 0;
    loop {
        let mut avail_out = buf.len();
        let mut out_off = 0;
        let r = BrotliDecompressStream(&mut avail_in, &mut in_off, input, &mut avail_out, &mut out_off, &mut buf, &mut total, &mut st);
        out.extend_from_slice(&buf[..out_off]);
        if out.len() > DECODE_LIMIT {
            out.truncate(DECODE_LIMIT);
            return (out, Outcome::Limit);
        }
        match r {
            BrotliResult::ResultSuccess => return (out, Outcome::Done),
            BrotliResult::NeedsMoreOutput => {}
            BrotliResult::NeedsMoreInput => return (out, Outcome::Truncated),
            BrotliResult::ResultFailure => return (out, Outcome::Error),
        }
    }
}
