//! [CORE-5c] 본문 담기: 앞 1MiB만 보관하고 전체 크기를 센다(Q6). 중계는 이 모듈과 상관없이 전부 넘긴다(U1).
//! - `Body`: 보관한 앞부분(kept)·전체 바이트 수(total)·잘림(1MiB를 넘을 때만)·미완(경계보다 일찍 끊김)·해석 못함(틀린 chunked).
//! - `Chunks`: chunked 스트림을 옆에서 따라 읽어 데이터만 내놓는 점진 해석기(N6 — 크기 줄·확장·트레일러를 뗌).
//!   몇 바이트씩 들어와도 같은 결과. 모양이 틀리면 bad가 되고 그 뒤로는 아무것도 내놓지 않는다(V14).
//! - Debug를 구현하지 않는다 — 본문·헤더 값이 로그·패닉 문구로 나갈 길을 만들지 않는다(C30).
pub const BODY_KEEP: usize = 1024 * 1024;

const MAX_LINE: usize = 4096;
const MAX_TRAILERS: usize = 100;

#[derive(Clone, Default)]
pub struct Body {
    pub kept: Vec<u8>,
    pub total: u64,
    /// 전체가 1MiB를 넘어 앞부분만 보관함
    pub cut: bool,
    /// 경계(Content-Length·chunked 끝)보다 일찍 끊김
    pub incomplete: bool,
    /// chunked 모양이 틀려 데이터를 더 풀지 못함(중계는 그대로)
    pub unparsed: bool,
}

impl Body {
    /// [CORE-6] 늘릴 때는 지금 용량의 2배까지 잡되 1MiB를 넘지 않는다. 그냥 extend하면 Vec이 첫 조각 크기에서 2배씩 늘어
    /// 1MiB 근처에서 최대 2MiB를 잡았다(조각 크기가 들쭉날쭉할 때 — scripts/probe/core6-mem r [확인됨]).
    pub fn push(&mut self, b: &[u8]) {
        self.total = self.total.saturating_add(b.len() as u64);
        let room = BODY_KEEP - self.kept.len();
        let take = &b[..b.len().min(room)];
        let need = self.kept.len() + take.len();
        if need > self.kept.capacity() {
            let cap = BODY_KEEP.min(need.max(self.kept.capacity().saturating_mul(2)));
            self.kept.reserve_exact(cap - self.kept.len());
        }
        self.kept.extend_from_slice(take);
        self.cut = self.total > BODY_KEEP as u64;
    }

    /// [CORE-6] 본문 끝: 남는 용량을 줄인다(1MiB보다 작은 본문)
    pub fn finish(&mut self) {
        self.kept.shrink_to_fit();
    }
}

enum State {
    Size,
    Data(u64),
    DataEnd,
    Trailers(usize),
    Done,
    Bad,
}

pub struct Chunks {
    state: State,
    line: Vec<u8>,
}

impl Default for Chunks {
    fn default() -> Self {
        Self::new()
    }
}

fn chunk_size(line: &[u8]) -> Option<u64> {
    let hex = line.split(|&c| c == b';').next().unwrap_or(line);
    if hex.is_empty() || hex.len() > 16 || !hex.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    u64::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()
}

impl Chunks {
    pub fn new() -> Self {
        Self { state: State::Size, line: Vec::new() }
    }

    pub fn bad(&self) -> bool {
        matches!(self.state, State::Bad)
    }

    pub fn done(&self) -> bool {
        matches!(self.state, State::Done)
    }

    // CRLF로 끝나는 줄 하나를 모은다. 다 모으면 Some(줄), 길거나 LF만이면 Bad
    fn take_line(&mut self, b: u8) -> Option<Vec<u8>> {
        self.line.push(b);
        if b == b'\n' {
            let l = std::mem::take(&mut self.line);
            return match l.strip_suffix(b"\r\n") {
                Some(x) => Some(x.to_vec()),
                None => {
                    self.state = State::Bad;
                    None
                }
            };
        }
        if self.line.len() > MAX_LINE + 1 {
            self.state = State::Bad;
        }
        None
    }

    pub fn feed(&mut self, mut b: &[u8], out: &mut dyn FnMut(&[u8])) {
        while !b.is_empty() {
            match self.state {
                State::Done | State::Bad => return,
                State::Data(rem) => {
                    let k = b.len().min(usize::try_from(rem).unwrap_or(usize::MAX));
                    out(&b[..k]);
                    b = &b[k..];
                    let left = rem - k as u64;
                    self.state = if left == 0 { State::DataEnd } else { State::Data(left) };
                }
                State::DataEnd => {
                    let byte = b[0];
                    b = &b[1..];
                    self.line.push(byte);
                    let want: &[u8] = &b"\r\n"[..self.line.len()];
                    if self.line != want {
                        self.state = State::Bad;
                    } else if self.line.len() == 2 {
                        self.line.clear();
                        self.state = State::Size;
                    }
                }
                State::Size => {
                    let byte = b[0];
                    b = &b[1..];
                    if let Some(l) = self.take_line(byte) {
                        self.state = match chunk_size(&l) {
                            None => State::Bad,
                            Some(0) => State::Trailers(0),
                            Some(n) => State::Data(n),
                        };
                    }
                }
                State::Trailers(n) => {
                    let byte = b[0];
                    b = &b[1..];
                    if let Some(l) = self.take_line(byte) {
                        self.state = if l.is_empty() {
                            State::Done
                        } else if n >= MAX_TRAILERS {
                            State::Bad
                        } else {
                            State::Trailers(n + 1)
                        };
                    }
                }
            }
        }
    }
}
