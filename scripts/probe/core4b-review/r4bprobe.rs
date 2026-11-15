// [CORE-4b 검토] 설정 파일 경로·읽기·JSON 해석 실험(std + serde_json + windows-sys). 제품 코드가 아니다.
// 빌드: %TEMP%\sumun-core4b-review\r4bprobe 에 사본을 두고 cargo build --offline
// 모드:
//   paths                 — env LOCALAPPDATA, SHGetKnownFolderPath(LocalAppData), 둘로 만든 settings.json 경로
//   read <path> [capKiB]  — fs::read(전체) 또는 take(cap) 읽기, 3초 안에 끝나는지(별도 스레드), 결과·오류 코드·시간
//   json <path>           — serde_json으로 Value / 구조체(모르는 키 무시) / 구조체(deny_unknown_fields)로 해석한 결과
use serde::Deserialize;
use std::io::Read;
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct Loose {
    allow: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct Strict {
    allow: Vec<String>,
}

fn known_local() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{FOLDERID_LocalAppData, SHGetKnownFolderPath};
    unsafe {
        let mut p: *mut u16 = std::ptr::null_mut();
        let r = SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, std::ptr::null_mut(), &mut p);
        let out = if r == 0 && !p.is_null() {
            let mut n = 0;
            while *p.add(n) != 0 {
                n += 1;
            }
            Some(PathBuf::from(std::ffi::OsString::from_wide(std::slice::from_raw_parts(p, n))))
        } else {
            None
        };
        CoTaskMemFree(p as *const _);
        out
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("paths") => {
            let env = std::env::var_os("LOCALAPPDATA");
            println!("env LOCALAPPDATA = {:?}", env);
            if let Some(e) = &env {
                let p = PathBuf::from(e).join("sumun").join("settings.json");
                println!("env path = {:?} absolute={} exists={}", p, p.is_absolute(), p.exists());
                if let Ok(c) = std::fs::canonicalize(&p) {
                    println!("env canon = {:?}", c);
                }
            }
            println!("known LocalAppData = {:?}", known_local());
        }
        Some("read") => {
            let path = PathBuf::from(&args[1]);
            let cap: Option<u64> = args.get(2).and_then(|s| s.parse().ok()).map(|k: u64| k * 1024);
            let (tx, rx) = mpsc::channel();
            let t0 = Instant::now();
            std::thread::spawn(move || {
                let r = (|| -> std::io::Result<usize> {
                    let md = std::fs::metadata(&path);
                    eprintln!("metadata: {:?}", md.as_ref().map(|m| (m.is_file(), m.is_dir(), m.len())).map_err(|e| e.raw_os_error()));
                    let f = std::fs::File::open(&path)?;
                    let mut v = Vec::new();
                    match cap {
                        Some(c) => f.take(c + 1).read_to_end(&mut v)?,
                        None => {
                            let mut f = f;
                            f.read_to_end(&mut v)?
                        }
                    };
                    Ok(v.len())
                })();
                let _ = tx.send(r);
            });
            match rx.recv_timeout(Duration::from_secs(3)) {
                Ok(Ok(n)) => println!("read OK {} bytes in {}ms (cap {:?} exceeded={})", n, t0.elapsed().as_millis(), cap, cap.is_some_and(|c| n as u64 > c)),
                Ok(Err(e)) => println!("read ERR kind={:?} os={:?} in {}ms", e.kind(), e.raw_os_error(), t0.elapsed().as_millis()),
                Err(_) => {
                    println!("read BLOCKED: 3초 안에 끝나지 않음");
                    std::process::exit(3);
                }
            }
        }
        Some("json") => {
            let t0 = Instant::now();
            let bytes = match std::fs::read(&args[1]) {
                Ok(b) => b,
                Err(e) => {
                    println!("read ERR {:?}", e.raw_os_error());
                    return;
                }
            };
            let short = |s: String| s.chars().take(160).collect::<String>();
            match serde_json::from_slice::<serde_json::Value>(&bytes) {
                Ok(v) => println!("Value OK: {}", short(v.to_string())),
                Err(e) => println!("Value ERR: {}", e),
            }
            match serde_json::from_slice::<Loose>(&bytes) {
                Ok(v) => println!("Loose OK: n={} first={:?}", v.allow.len(), v.allow.first().map(|s| short(format!("{:?}", s)))),
                Err(e) => println!("Loose ERR: {}", e),
            }
            match serde_json::from_slice::<Strict>(&bytes) {
                Ok(v) => println!("Strict OK: n={}", v.allow.len()),
                Err(e) => println!("Strict ERR: {}", e),
            }
            println!("({} bytes, {}ms)", bytes.len(), t0.elapsed().as_millis());
        }
        _ => eprintln!("모드: paths | read <path> [capKiB] | json <path>"),
    }
}
