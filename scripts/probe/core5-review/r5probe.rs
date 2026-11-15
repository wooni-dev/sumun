// [CORE-5 검토] 기록에 헤더·본문을 담을 때의 크기·잠금·메모리·압축 실험(sumun 코드와 무관한 별도 크레이트).
// 사용: r5probe <json|lock|mem|bomb>
use std::alloc::{GlobalAlloc, Layout, System};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Serialize;

// 힙 사용량을 세는 할당기
struct Count;
static NOW: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let p = System.alloc(l);
        if !p.is_null() {
            let n = NOW.fetch_add(l.size(), Ordering::Relaxed) + l.size();
            PEAK.fetch_max(n, Ordering::Relaxed);
        }
        p
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        System.dealloc(p, l);
        NOW.fetch_sub(l.size(), Ordering::Relaxed);
    }
}
#[global_allocator]
static A: Count = Count;
fn heap() -> usize {
    NOW.load(Ordering::Relaxed)
}
const MIB: usize = 1024 * 1024;

#[derive(Clone, Serialize)]
struct RecBytes {
    id: u64,
    url: String,
    headers: Vec<(String, Vec<u8>)>,
    body: Vec<u8>,
}

#[derive(Clone, Serialize)]
struct RecText {
    id: u64,
    url: String,
    headers: Vec<(String, String)>,
    body: String,
}

fn json() {
    let zeros = vec![0u8; MIB];
    let high: Vec<u8> = (0..MIB).map(|i| (200 + (i % 56)) as u8).collect();
    let ascii: Vec<u8> = (0..MIB).map(|i| b'a' + (i % 26) as u8).collect();
    for (name, b) in [("0x00", &zeros), ("0xC8~0xFF", &high), ("ASCII a~z", &ascii)] {
        let as_vec = serde_json::to_vec(&RecBytes { id: 1, url: String::new(), headers: vec![], body: b.clone() }).unwrap().len();
        let b64 = base64::engine::general_purpose::STANDARD.encode(b);
        let as_b64 = serde_json::to_vec(&RecText { id: 1, url: String::new(), headers: vec![], body: b64 }).unwrap().len();
        let lossy = String::from_utf8_lossy(b).into_owned();
        let as_lossy = serde_json::to_vec(&RecText { id: 1, url: String::new(), headers: vec![], body: lossy.clone() }).unwrap().len();
        println!("body 1MiB {name}: Vec<u8> JSON {as_vec}B ({:.2}x), base64 JSON {as_b64}B ({:.2}x), lossy String JSON {as_lossy}B ({:.2}x, lossy 길이 {}B)",
            as_vec as f64 / MIB as f64, as_b64 as f64 / MIB as f64, as_lossy as f64 / MIB as f64, lossy.len());
    }
    // 헤더 1,000개 × 값 200B
    let hs: Vec<(String, Vec<u8>)> = (0..1000).map(|i| (format!("x-h{i:04}"), vec![b'v'; 200])).collect();
    let hv = serde_json::to_vec(&RecBytes { id: 1, url: String::new(), headers: hs.clone(), body: vec![] }).unwrap().len();
    let ht: Vec<(String, String)> = hs.iter().map(|(n, v)| (n.clone(), String::from_utf8_lossy(v).into_owned())).collect();
    let htj = serde_json::to_vec(&RecText { id: 1, url: String::new(), headers: ht, body: String::new() }).unwrap().len();
    println!("헤더 1,000개×값 200B(원문 약 {}B): 값 Vec<u8> JSON {hv}B, 값 String JSON {htj}B", 1000 * (7 + 2 + 200 + 2));
    // 10,000건 × 본문 1MiB(바이트 배열)를 한 응답으로
    let one = serde_json::to_vec(&RecBytes { id: 1, url: String::new(), headers: vec![], body: ascii.clone() }).unwrap().len();
    println!("추정: after=0 한 번에 256건×1MiB ASCII = Vec<u8> JSON 약 {}MiB", one * 256 / MIB);
}

fn lock() {
    // 256건 × 1MiB 본문이 든 기록 목록. 다른 스레드가 1ms마다 작은 기록을 넣으며 잠금 대기 시간을 잰다
    let log: Arc<Mutex<Vec<RecBytes>>> = Arc::new(Mutex::new(
        (0..256).map(|i| RecBytes { id: i, url: format!("http://x/{i}"), headers: vec![("a".into(), vec![b'b'; 100])], body: vec![b'a'; MIB] }).collect(),
    ));
    let waits: Arc<Mutex<Vec<(u8, u128)>>> = Arc::new(Mutex::new(vec![]));
    let phase = Arc::new(AtomicUsize::new(0));
    let (l2, w2, p2) = (log.clone(), waits.clone(), phase.clone());
    let pusher = thread::spawn(move || {
        let mut i = 1000u64;
        while p2.load(Ordering::Relaxed) < 3 {
            let ph = p2.load(Ordering::Relaxed) as u8;
            let t = Instant::now();
            {
                let mut g = l2.lock().unwrap();
                g.push(RecBytes { id: i, url: String::new(), headers: vec![], body: vec![] });
                g.pop();
            }
            w2.lock().unwrap().push((ph, t.elapsed().as_micros()));
            i += 1;
            thread::sleep(Duration::from_millis(1));
        }
    });
    // phase 0: 기준선(아무 일 없음) 1초
    thread::sleep(Duration::from_secs(1));
    // phase 1: 잠근 채 전체 clone 반복 1초
    phase.store(1, Ordering::Relaxed);
    let end = Instant::now() + Duration::from_secs(1);
    let mut n1 = 0;
    let mut t1 = 0u128;
    while Instant::now() < end {
        let t = Instant::now();
        let c: Vec<RecBytes> = log.lock().unwrap().clone();
        t1 += t.elapsed().as_micros();
        n1 += 1;
        drop(c);
    }
    // phase 2: 잠근 채 clone + JSON(Vec<u8>) 반복 1초
    phase.store(2, Ordering::Relaxed);
    let end = Instant::now() + Duration::from_secs(1);
    let mut n2 = 0;
    let mut t2 = 0u128;
    let mut size = 0;
    while Instant::now() < end {
        let t = Instant::now();
        let g = log.lock().unwrap();
        let j = serde_json::to_vec(&*g).unwrap();
        drop(g);
        t2 += t.elapsed().as_micros();
        size = j.len();
        n2 += 1;
    }
    phase.store(3, Ordering::Relaxed);
    pusher.join().unwrap();
    let w = waits.lock().unwrap();
    for ph in 0..3u8 {
        let mut v: Vec<u128> = w.iter().filter(|x| x.0 == ph).map(|x| x.1).collect();
        v.sort();
        let max = v.last().copied().unwrap_or(0);
        let p50 = v.get(v.len() / 2).copied().unwrap_or(0);
        println!("phase {ph} ({}): push 잠금+넣기 {}회, 중앙값 {p50}us, 최대 {max}us", ["기준선", "잠근 채 clone", "잠근 채 JSON"][ph as usize], v.len());
    }
    println!("전체 clone(256MiB) 1회 평균 {}ms ({}회), 잠근 채 JSON 1회 평균 {}ms ({}회), JSON 크기 {}MiB", t1 / n1.max(1) / 1000, n1, t2 / n2.max(1) / 1000, n2, size / MIB);
}

fn mem() {
    let base = heap();
    let v: Vec<RecBytes> = (0..10_000).map(|i| RecBytes { id: i, url: String::new(), headers: vec![], body: vec![] }).collect();
    println!("빈 기록 10,000건: 힙 +{}B ({}B/건)", heap() - base, (heap() - base) / 10_000);
    drop(v);
    let base = heap();
    let v: Vec<RecBytes> = (0..1000).map(|i| RecBytes { id: i, url: String::new(), headers: (0..1000).map(|_| ("a".to_string(), vec![b'b'])).collect(), body: vec![] }).collect();
    let per = (heap() - base) / 1000;
    println!("헤더 1,000개(이름·값 각 1B, 원문 약 6KB)인 기록 1,000건: 힙 +{}MiB ({per}B/건) → 10,000건이면 약 {}MiB", (heap() - base) / MIB, per * 10_000 / MIB);
    drop(v);
    // 요청 머리 64KiB + 응답 머리 256KiB를 그대로 담은 기록 1,000건 (본문 없음)
    let base = heap();
    let v: Vec<RecBytes> = (0..1000)
        .map(|i| RecBytes { id: i, url: String::new(), headers: vec![("req".into(), vec![b'q'; 64 * 1024]), ("res".into(), vec![b'r'; 256 * 1024])], body: vec![] })
        .collect();
    println!("머리 64KiB+256KiB를 담은 기록 1,000건(본문 0): 힙 +{}MiB → 10,000건이면 약 {}MiB", (heap() - base) / MIB, (heap() - base) * 10 / MIB);
    drop(v);
}

fn bomb() {
    // 512MiB 0을 gzip으로 → 크기, 그리고 앞 1MiB만 풀 때의 힙 최대
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    let zeros = vec![0u8; MIB];
    for _ in 0..512 {
        enc.write_all(&zeros).unwrap();
    }
    let gz = enc.finish().unwrap();
    drop(zeros);
    println!("512MiB 0 → gzip {}B (비율 1:{})", gz.len(), 512 * MIB / gz.len());
    let base = heap();
    PEAK.store(base, Ordering::Relaxed);
    let t = Instant::now();
    let mut d = flate2::read::GzDecoder::new(&gz[..]);
    let mut out = vec![0u8; MIB];
    let mut got = 0;
    while got < MIB {
        match d.read(&mut out[got..]) {
            Ok(0) | Err(_) => break,
            Ok(n) => got += n,
        }
    }
    println!("앞 1MiB만 풀기: {got}B, {}ms, 힙 최대 +{}KiB", t.elapsed().as_millis(), (PEAK.load(Ordering::Relaxed) - base) / 1024);
    let base = heap();
    PEAK.store(base, Ordering::Relaxed);
    let t = Instant::now();
    let mut d = flate2::read::GzDecoder::new(&gz[..]);
    let mut all = Vec::new();
    let _ = d.read_to_end(&mut all);
    println!("끝까지 풀기(read_to_end): {}MiB, {}ms, 힙 최대 +{}MiB", all.len() / MIB, t.elapsed().as_millis(), (PEAK.load(Ordering::Relaxed) - base) / MIB);
}

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("json") => json(),
        Some("lock") => lock(),
        Some("mem") => mem(),
        Some("bomb") => bomb(),
        _ => eprintln!("사용: r5probe <json|lock|mem|bomb>"),
    }
}
