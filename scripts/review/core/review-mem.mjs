// [CORE 검토] 256MiB 보관 상한 뒤 프로세스 메모리가 멈추는지(늘기만 하지 않는지) 단계별로 잰다.
// 실행: node scripts/review/core/review-mem.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, sleep, waitFor, check, results, curlStat, sumunMem } from './lib.mjs';

const exe = build();
const P = await freePort();
const D = await freePort();
const MiB = 1024 * 1024;
const resp = Buffer.alloc(MiB, 0x79);
const dest = http.createServer((req, res) => {
  req.on('data', () => {});
  req.on('end', () => { res.writeHead(200, { 'Content-Length': resp.length }); res.end(resp); });
});
await new Promise((r) => dest.listen(D, '127.0.0.1', r));
const file = path.join(os.tmpdir(), `sumun-review-mem-${process.pid}.bin`);
fs.writeFileSync(file, Buffer.alloc(MiB, 0x7a));
async function pool(n, conc, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (i < n) { const j = i++; await fn(j); } }));
}
const app = await launchApp(exe, P);
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
  const stages = [`0: ${sumunMem()}`];
  let done = 0;
  for (const n of [150, 150, 150, 150]) {
    await pool(n, 8, (i) => curlStat(['-x', `http://127.0.0.1:${P}`, '--data-binary', `@${file}`, `http://127.0.0.1:${D}/m${done + i}`]));
    done += n;
    await sleep(1500);
    stages.push(`${done}: ${sumunMem()} | ${(await app.state()).replace(/.*허용 이름 없음/, '')}`);
  }
  check('M1 단계별 메모리(요청 수: Id Private WorkingSet | 상태)', null, stages);
} finally {
  await app.close();
  dest.close();
  fs.rmSync(file, { force: true });
}
console.log(`합계: INFO ${results.length}`);
process.exit(0);
