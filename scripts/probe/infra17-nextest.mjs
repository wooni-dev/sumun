// [INFRA-17] 실측 E456: cargo nextest의 JUnit 형식과 종료 코드를 사례별로 기록한다.
// 임시 폴더에 계획한 모양(루트 Cargo.toml, test/a/*.rs, 실행마다 만드는 묶음 target/sumun-tests/harness.rs)을 만들고
// 시나리오마다 nextest를 실행해 종료 코드와 junit.xml 원문을 출력한다. 저장소 파일은 바꾸지 않는다.
//   사용: node scripts/probe/infra17-nextest.mjs [시나리오...]   (없으면 전부)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
const env = { ...process.env, PATH: `${cargoBin};${process.env.PATH}` };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'infra17-nextest-'));
const w = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const fwd = (p) => p.replaceAll('\\', '/');

w('Cargo.toml', `[package]
name = "probe"
version = "0.0.0"
edition = "2021"
publish = false
autotests = false

[[test]]
name = "sumun_tests"
path = "target/sumun-tests/harness.rs"
`);
w('src/lib.rs', 'pub fn add(a: i32, b: i32) -> i32 { a + b }\n');
w('test/a/basic.rs', `#[test] fn passes() { assert_eq!(probe::add(2, 3), 5); }
#[test] fn fails() { assert_eq!(probe::add(2, 3), 6, "일부러 실패"); }
#[test] #[ignore] fn ignored() { panic!("무시됨"); }
#[test] fn exits0() { std::process::exit(0); }
#[test] fn todo_panic() { todo!() }
`);
w('test/a/flaky.rs', `#[test] fn flaky() {
  let m = std::env::temp_dir().join("infra17-flaky-marker");
  if !m.exists() { std::fs::write(&m, "x").unwrap(); panic!("첫 시도 실패"); }
  std::fs::remove_file(&m).unwrap();
}
`);
w('test/a/slow.rs', '#[test] fn slow() { std::thread::sleep(std::time::Duration::from_secs(20)); }\n');
w('test/a/_util.rs', 'pub fn helper() -> i32 { 1 }\n');

function harness(files) {
  const mods = files.map((f) => `  #[path = "${fwd(path.join(root, 'test', 'a', f))}"] pub mod ${f.replace(/\.rs$/, '')};`).join('\n');
  w('target/sumun-tests/harness.rs', `pub mod d_a {\n${mods}\n}\n`);
}

const toolConfig = path.join(root, 'sumun-nextest.toml');
fs.writeFileSync(
  toolConfig,
  `[profile.sumun]
retries = 0
fail-fast = false
slow-timeout = { period = "2s", terminate-after = 2 }
[profile.sumun.junit]
path = "junit.xml"
[profile.sumunretry]
retries = 1
fail-fast = false
[profile.sumunretry.junit]
path = "junit.xml"
`,
);

function run(name, files, profile, extra = []) {
  harness(files);
  const junit = path.join(root, 'target', 'nextest', profile, 'junit.xml');
  fs.rmSync(junit, { force: true });
  const r = spawnSync('cargo', ['nextest', 'run', '--test', 'sumun_tests', '--tool-config-file', `sumun:${toolConfig}`, '--profile', profile, ...extra], { cwd: root, env, encoding: 'utf8', timeout: 600000 });
  console.log(`\n===== ${name} (profile ${profile}, args ${extra.join(' ') || '-'}) → 종료 코드 ${r.status}${r.error ? ` 오류 ${r.error.code}` : ''}`);
  console.log((r.stderr || '').split('\n').filter((l) => /error|FAIL|PASS|SKIP|TIMEOUT|SIGSEGV|Summary|tests run|warning: |no tests/.test(l)).slice(-15).join('\n'));
  console.log(`--- junit (${fs.existsSync(junit) ? '있음' : '없음'})`);
  if (fs.existsSync(junit)) console.log(fs.readFileSync(junit, 'utf8').replace(/<system-(out|err)>[\s\S]*?<\/system-\1>/g, '<system-$1>…</system-$1>'));
}

const want = new Set(process.argv.slice(2));
const on = (n) => want.size === 0 || want.has(n);
console.log(`임시 폴더: ${root}`);
if (on('basic')) run('basic: 통과·실패·ignore·exit(0)·todo!', ['basic.rs', '_util.rs'], 'sumun');
if (on('flaky')) run('flaky: 재시도 1번 뒤 통과', ['flaky.rs'], 'sumunretry');
if (on('slow')) run('slow: 시간 초과 종료', ['slow.rs'], 'sumun');
if (on('none')) run('none: 필터에 맞는 테스트 0개', ['basic.rs'], 'sumun', ['-E', 'test(nothing_matches)']);
if (on('build')) {
  w('test/a/broken.rs', '#[test] fn broken() { let x: i32 = "문자"; }\n');
  run('build: 컴파일 오류', ['basic.rs', 'broken.rs'], 'sumun');
}
if (on('noconfig')) {
  const r = spawnSync('cargo', ['nextest', 'run', '--test', 'sumun_tests', '--profile', 'sumun'], { cwd: root, env, encoding: 'utf8' });
  console.log(`\n===== noconfig: 도구 설정 없이 profile sumun → 종료 코드 ${r.status}\n${(r.stderr || '').split('\n').slice(-4).join('\n')}`);
}
