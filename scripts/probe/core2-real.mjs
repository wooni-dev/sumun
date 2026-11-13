// [CORE-2] E473(O31) 실제 클라이언트 실측.
//  A) 이번 빌드 sumun.exe를 WebDriver 없이 --port=P로 직접 켜고(stdout·stderr를 받음), 실제 curl.exe로
//     ① chunked 업로드 ② Expect: 100-continue 업로드 ③ 자기 자신으로 도는 요청 ④ 70KB 헤더 ⑤ HTTP/1.0 을 보낸다.
//     모든 요청의 Cookie에 표식을 넣고, 끝난 뒤 앱 stdout·stderr에 표식이 없는지 본다(C30).
//  B) WebDriver로 켜서 ③·④를 다시 보내고 창의 거절 줄(loop·headers-too-large)을 읽는다(Q11).
// 실행: node scripts/probe/core2-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor, sleep, curl } from '../../test/core/_app.mjs';

const MARK = 'zq7-core2-secret';
const exe = build();
const seen = [];
const dest = http.createServer((req, res) => {
  let body = '';
  req.setEncoding('latin1');
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, te: req.headers['transfer-encoding'] ?? null, expect: req.headers.expect ?? null, via: req.headers.via, body });
    res.end('dest-ok');
  });
});
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
const D = dest.address().port;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'sumun-core2-'));
const bigHeader = path.join(tmp, 'big-header.txt');
writeFileSync(bigHeader, `X-Big: ${'a'.repeat(70_000)}\r\n`);
const cookie = ['-H', `Cookie: sid=${MARK}`];

async function runAll(P) {
  const x = ['-x', `http://127.0.0.1:${P}`];
  const r = {};
  r.chunked = await curl([...x, ...cookie, '-H', 'Transfer-Encoding: chunked', '--data-binary', 'hello-chunked-sumun', `http://127.0.0.1:${D}/chunked`]);
  const t0 = Date.now();
  r.expect = await curl([...x, ...cookie, '-H', 'Expect: 100-continue', '--expect100-timeout', '5', '--data-binary', 'hello-expect-sumun', `http://127.0.0.1:${D}/expect`]);
  r.expectMs = Date.now() - t0;
  r.loop = await curl([...x, ...cookie, `http://127.0.0.1:${P}/self`]);
  r.big = await curl([...x, ...cookie, '-H', `@${bigHeader}`, `http://127.0.0.1:${D}/big`]);
  r.http10 = await curl([...x, ...cookie, '-0', `http://127.0.0.1:${D}/old`]);
  return r;
}

// A) 직접 실행
const P = await freePort();
const app = spawn(exe, [`--port=${P}`], { stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
let err = '';
app.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
app.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
await sleep(4000);
const a = await runAll(P);
app.kill();
await sleep(500);
const show = (v) => (typeof v === 'object' ? `${v.code} ${JSON.stringify(v.body.slice(0, 60))}` : v);
console.log(`A 직접 실행 --port=${P}`);
for (const k of Object.keys(a)) console.log(`  ${k}: ${show(a[k])}`);
console.log(`A 목적지가 받은 것: ${JSON.stringify(seen)}`);
console.log(`A 앱 stdout ${out.length}바이트·stderr ${err.length}바이트, 표식 포함: stdout ${out.includes(MARK)}, stderr ${err.includes(MARK)}`);
if (err) console.log(`A stderr 내용: ${JSON.stringify(err.slice(0, 300))}`);

// B) WebDriver로 창의 거절 줄
const Q = await freePort();
const w = await launchApp(exe, String(Q));
try {
  await waitFor(async () => (await w.state())?.includes('켜짐'), 10000, '켜짐');
  const b1 = await curl(['-x', `http://127.0.0.1:${Q}`, `http://127.0.0.1:${Q}/self`]);
  const b2 = await curl(['-x', `http://127.0.0.1:${Q}`, '-H', `@${bigHeader}`, `http://127.0.0.1:${D}/big`]);
  await waitFor(async () => (await w.rows()).length >= 2, 5000, '줄 2개');
  console.log(`B 창(--port=${Q}): curl ${b1.code}·${b2.code}, 상태 ${JSON.stringify(await w.state())}, 줄 ${JSON.stringify(await w.rows())}`);
} finally {
  await w.close();
  dest.close();
  rmSync(tmp, { recursive: true, force: true });
}
