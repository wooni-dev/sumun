// [CORE-5c] E499(O31)·E500 실제 클라이언트 실측. 이번 빌드 앱을 WebDriver로 켜고 실제 curl로
//  ① 2MiB 업로드(--data-binary) → 목적지가 받은 sha256 같음, 창 줄에 "요청 2097152B"와 "(잘림)"
//  ② chunked 응답 3청크(합 10바이트) → 창 줄에 "응답 10B"
//  ③ gzip 응답(--compressed 없이) → curl이 받은 바이트 = 목적지가 보낸 압축 바이트, 창 줄 "응답 <압축 크기>B"
//  ④ [탐색] 64MiB 내려받기 시간: 앱을 거칠 때와 직접 받을 때
// 실행: node scripts/probe/core5c-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const gz = zlib.gzipSync(Buffer.from('hello sumun '.repeat(1000)));
const big = Buffer.alloc(64 * 1024 * 1024, 3);
const sums = {};
const srv = http.createServer((req, res) => {
  const h = crypto.createHash('sha256');
  req.on('data', (d) => h.update(d));
  req.on('end', () => {
    sums[req.url] = h.digest('hex');
    if (req.url === '/chunks') { res.write('abc'); res.write('defg'); return res.end('hij'); }
    if (req.url === '/gzip') { res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': gz.length }); return res.end(gz); }
    if (req.url === '/big') { res.writeHead(200, { 'content-length': big.length }); return res.end(big); }
    res.end('ok');
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;

function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '60', '-o', '-', '-w', '\n%{http_code}', ...args]);
    const parts = [];
    c.stdout.on('data', (d) => parts.push(d));
    c.on('close', () => {
      const all = Buffer.concat(parts);
      const i = all.lastIndexOf(10);
      res({ code: all.subarray(i + 1).toString().trim(), body: all.subarray(0, i) });
    });
  });
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-core5c-real-'));
const file = path.join(dir, 'up.bin');
const up = crypto.randomBytes(2 * 1024 * 1024);
fs.writeFileSync(file, up);
const P = await freePort();
const app = await launchApp(exe, String(P));
const x = `http://127.0.0.1:${P}`;
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const r1 = await curl(['-x', x, '--data-binary', `@${file}`, `http://127.0.0.1:${D}/upload`]);
  let row1 = '';
  await waitFor(async () => { row1 = (await app.rows()).find((t) => t.includes('/upload')) ?? ''; return row1.includes('요청 2097152B'); }, 5000, '업로드 줄').catch(() => {});
  check('① 2MiB 업로드', r1.code === '200' && sums['/upload'] === sha(up) && row1.includes('요청 2097152B') && row1.includes('(잘림)'), `curl ${r1.code}, sha256 같음 ${sums['/upload'] === sha(up)}, 줄 "${row1}"`);

  const r2 = await curl(['-x', x, `http://127.0.0.1:${D}/chunks`]);
  let row2 = '';
  await waitFor(async () => { row2 = (await app.rows()).find((t) => t.includes('/chunks')) ?? ''; return row2.includes('응답 10B'); }, 5000, 'chunked 줄').catch(() => {});
  check('② chunked 응답', r2.body.toString() === 'abcdefghij' && row2.includes('응답 10B'), `curl 본문 "${r2.body}", 줄 "${row2}"`);

  const r3 = await curl(['-x', x, `http://127.0.0.1:${D}/gzip`]);
  let row3 = '';
  await waitFor(async () => { row3 = (await app.rows()).find((t) => t.includes('/gzip')) ?? ''; return row3.includes(`응답 ${gz.length}B`); }, 5000, 'gzip 줄').catch(() => {});
  check('③ gzip 그대로', r3.body.equals(gz) && row3.includes(`응답 ${gz.length}B`), `curl이 받은 ${r3.body.length}B = 압축 ${gz.length}B ${r3.body.equals(gz)}, 줄 "${row3}"`);

  const t1 = Date.now();
  const via = await curl(['-x', x, `http://127.0.0.1:${D}/big`]);
  const viaMs = Date.now() - t1;
  const t2 = Date.now();
  const direct = await curl([`http://127.0.0.1:${D}/big`]);
  const directMs = Date.now() - t2;
  console.log(`④ [탐색] 64MiB 내려받기: 앱을 거침 ${viaMs}ms(${via.code}, ${via.body.length}B), 직접 ${directMs}ms(${direct.code}, ${direct.body.length}B)`);
} finally {
  srv.closeAllConnections?.();
  srv.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  await app.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
