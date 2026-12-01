// [INFRA-38] E780·E781: 전체 npm test를 돌리며 5초마다 여유 메모리와 이름별 프로세스 수·작업 집합을 적는다.
// 실행: node scripts/probe/infra38-mem.mjs <출력 폴더>
//   <출력 폴더>/mem.jsonl  — 5초마다 한 줄 {t, freeMB, procs: {이름: [수, MB]}}
//   <출력 폴더>/npm-test.log — npm test 출력 전체
//   끝(또는 Ctrl+C·강제 종료 전까지 적힌 줄)에서 요약을 출력한다: 여유 메모리 최저·그때의 이름별 수·이름별 최대 수·최대 MB
// 프로세스 목록은 tasklist(CSV)로 읽는다(읽기만). 아무것도 끄지 않는다.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out = process.argv[2];
if (!out) { console.log('사용: node scripts/probe/infra38-mem.mjs <출력 폴더>'); process.exit(2); }
mkdirSync(out, { recursive: true });
const jsonl = path.join(out, 'mem.jsonl');
writeFileSync(jsonl, '');
const NAMES = ['sumun.exe', 'sumun-collector.exe', 'msedgewebview2.exe', 'msedgedriver.exe', 'tauri-driver.exe', 'node.exe', 'cargo.exe', 'rustc.exe', 'cargo-nextest.exe', 'curl.exe', 'powershell.exe'];
const t0 = Date.now();
const rows = [];

function sample() {
  const r = spawnSync('tasklist.exe', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const procs = {};
  for (const line of (r.stdout ?? '').split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)","(\d+)","[^"]*","\d+","([\d,.]+) K"$/);
    if (!m) continue;
    const name = m[1].toLowerCase();
    if (!NAMES.includes(name)) continue;
    const kb = Number(m[3].replace(/[,.]/g, ''));
    const p = (procs[name] ??= [0, 0]);
    p[0] += 1;
    p[1] += Math.round(kb / 1024);
  }
  const row = { t: Math.round((Date.now() - t0) / 1000), freeMB: Math.round(os.freemem() / 1048576), procs };
  rows.push(row);
  appendFileSync(jsonl, JSON.stringify(row) + '\n');
}

function summary() {
  if (!rows.length) return;
  const low = rows.reduce((a, b) => (b.freeMB < a.freeMB ? b : a));
  console.log(`표본 ${rows.length}개, ${rows.at(-1).t}초`);
  console.log(`여유 메모리 최저 ${low.freeMB}MB (t=${low.t}s), 그때: ${JSON.stringify(low.procs)}`);
  for (const n of NAMES) {
    const c = Math.max(0, ...rows.map((r) => r.procs[n]?.[0] ?? 0));
    const mb = Math.max(0, ...rows.map((r) => r.procs[n]?.[1] ?? 0));
    if (c) console.log(`${n}: 최대 ${c}개, 최대 ${mb}MB`);
  }
  console.log(`처음 여유 ${rows[0].freeMB}MB, 마지막 여유 ${rows.at(-1).freeMB}MB`);
}

const log = createWriteStream(path.join(out, 'npm-test.log'));
const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test'], { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
sample();
const timer = setInterval(sample, 5000);
child.on('exit', (code) => {
  clearInterval(timer);
  sample();
  log.end();
  console.log(`npm test 종료 코드 ${code}`);
  summary();
});
process.on('SIGINT', () => { summary(); process.exit(130); });
