// [CORE-6] 실험: 실제 앱(이번 빌드)에서 어떤 흐름이 Private 메모리를 늘리는지 나눠 잰다.
//  up = 1MiB 업로드·응답 2B 300건, down = 요청 0B·1MiB 내려받기 300건, both = 둘 다 300건(검토 에이전트 review-mem과 같은 모양)
//  앱마다 새로 켜고, 시작 직후·100건마다 sumun.exe(이 포트) Private·WorkingSet을 잰다.
// 실행: node scripts/probe/core6-app.mjs [up|down|both ...]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor, sleep } from '../../test/core/_app.mjs';

const MiB = 1024 * 1024;
const modes = process.argv.slice(2).length ? process.argv.slice(2) : ['up', 'down', 'both'];
const exe = build();
const big = Buffer.alloc(MiB, 0x79);
const srv = http.createServer((req, res) => {
  req.on('data', () => {});
  req.on('end', () => {
    if (req.url.startsWith('/down') || req.url.startsWith('/both')) { res.writeHead(200, { 'content-length': big.length }); res.end(big); } else res.end('ok');
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;
const file = path.join(os.tmpdir(), `sumun-core6-${process.pid}.bin`);
fs.writeFileSync(file, Buffer.alloc(MiB, 0x7a));

function curl(args) {
  return new Promise((res) => { const c = spawn('curl.exe', ['-s', '-m', '60', '-o', 'NUL', '-w', '%{http_code}', ...args]); let o = ''; c.stdout.on('data', (d) => { o += d; }); c.on('close', () => res(o)); });
}
function mem(port) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='sumun.exe'" | Where-Object { $_.CommandLine -like '*--port=${port}*' } | ForEach-Object { (Get-Process -Id $_.ProcessId) | ForEach-Object { "$($_.PrivateMemorySize64) $($_.WorkingSet64)" } }`], { encoding: 'utf8' });
  const [p, w] = r.stdout.trim().split(/\s+/).map(Number);
  return `private ${(p / MiB).toFixed(1)}MiB ws ${(w / MiB).toFixed(1)}MiB`;
}
for (const mode of modes) {
  const P = await freePort();
  const app = await launchApp(exe, String(P));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
    const out = [`0: ${mem(P)}`];
    for (let done = 0; done < 300;) {
      const batch = Array.from({ length: 8 }, (_, k) => done + k);
      await Promise.all(batch.map((i) => curl(mode === 'down' ? ['-x', `http://127.0.0.1:${P}`, `http://127.0.0.1:${D}/down${i}`] : ['-x', `http://127.0.0.1:${P}`, '--data-binary', `@${file}`, `http://127.0.0.1:${D}/${mode}${i}`])));
      done += 8;
      if (done % 104 === 0 || done >= 300) { await sleep(1000); out.push(`${done}: ${mem(P)} |${(await app.state()).replace(/.*허용 이름 없음/, '')}`); }
    }
    console.log(`${mode}: ${out.join(' / ')}`);
  } finally {
    await app.close();
  }
}
srv.close();
fs.rmSync(file, { force: true });
