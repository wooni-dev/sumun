// [CORE-6] 실험: 본문 보관 방식에 따른 프로세스 메모리(Private·WorkingSet). 기록마다 1MiB 본문 2개를 16KiB씩 쌓고,
// 128건(= 256MiB)을 보관하며 오래된 것부터 지운다(CORE-5d와 같은 패턴). 600건 동안 150건마다 잰다.
// 방식: a = 지금(Vec::new + extend_from_slice), b = 처음에 1MiB 용량, c = 16KiB 조각 목록(Vec<Box<[u8]>>), d = a + 끝날 때 shrink_to_fit
// 실행: core6-mem.exe <a|b|c|d>
use std::collections::VecDeque;

use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX};
use windows_sys::Win32::System::Threading::GetCurrentProcess;

const KEEP: usize = 1024 * 1024;
const PIECE: usize = 16 * 1024;

enum Body {
    Flat(Vec<u8>),
    Pieces(Vec<Box<[u8]>>),
}

fn mem() -> (usize, usize) {
    let mut c: PROCESS_MEMORY_COUNTERS_EX = unsafe { std::mem::zeroed() };
    c.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c as *mut _ as *mut _, c.cb) };
    (c.PrivateUsage, c.WorkingSetSize)
}

fn body(mode: &str, seed: u8) -> Body {
    let piece = vec![seed; PIECE];
    match mode {
        "c" => {
            let mut v = Vec::new();
            for _ in 0..KEEP / PIECE {
                v.push(piece.clone().into_boxed_slice());
            }
            Body::Pieces(v)
        }
        // r = a와 같지만 조각 크기가 소켓 읽기처럼 1~16,384바이트로 들쭉날쭉(rb = 처음에 1MiB 용량)
        "r" | "rb" => {
            let mut v = if mode == "rb" { Vec::with_capacity(KEEP) } else { Vec::new() };
            let mut x: u32 = (seed as u32).wrapping_mul(2654435761).wrapping_add(1);
            while v.len() < KEEP {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                let n = (1 + (x as usize % PIECE)).min(KEEP - v.len());
                v.extend_from_slice(&piece[..n]);
            }
            Body::Flat(v)
        }
        _ => {
            let mut v = if mode == "b" { Vec::with_capacity(KEEP) } else { Vec::new() };
            for _ in 0..KEEP / PIECE {
                v.extend_from_slice(&piece);
            }
            if mode == "d" {
                v.shrink_to_fit();
            }
            Body::Flat(v)
        }
    }
}

// s = 앱처럼 기록마다 새 스레드에서 a 방식으로 쌓고(동시 8개), 공유 목록에 넣는다
fn threaded(mode: &str) {
    use std::sync::{Arc, Mutex};
    let live: Arc<Mutex<VecDeque<(Body, Body)>>> = Arc::new(Mutex::new(VecDeque::new()));
    let (p0, w0) = mem();
    println!("{mode} 0: private {p0} ws {w0}");
    let inner = if mode == "sb" { "b" } else { "a" };
    for round in 0..(600 / 8) {
        let hs: Vec<_> = (0..8)
            .map(|k| {
                let live = live.clone();
                let inner = inner.to_string();
                std::thread::spawn(move || {
                    let rec = (body(&inner, k as u8), body(&inner, k as u8 + 1));
                    let mut g = live.lock().unwrap_or_else(|e| e.into_inner());
                    g.push_back(rec);
                    while g.len() > 128 {
                        g.pop_front();
                    }
                })
            })
            .collect();
        for h in hs {
            let _ = h.join();
        }
        let done = (round + 1) * 8;
        if done % 152 == 0 || done == 600 {
            let (p, w) = mem();
            println!("{mode} {done}: private {p} ws {w}");
        }
    }
}

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "a".into());
    if mode == "s" || mode == "sb" {
        return threaded(&mode);
    }
    let (p0, w0) = mem();
    println!("{mode} 0: private {p0} ws {w0}");
    let mut live: VecDeque<(Body, Body)> = VecDeque::new();
    for i in 1..=600u32 {
        live.push_back((body(&mode, i as u8), body(&mode, (i + 1) as u8)));
        while live.len() > 128 {
            live.pop_front();
        }
        if i % 150 == 0 {
            let (p, w) = mem();
            let cap: usize = live.iter().map(|(a, b)| [a, b].iter().map(|x| match x { Body::Flat(v) => v.capacity(), Body::Pieces(v) => v.len() * PIECE }).sum::<usize>()).sum();
            println!("{mode} {i}: private {p} ws {w} (보관 용량 합 {cap})");
        }
    }
}
