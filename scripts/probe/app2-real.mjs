// [APP-2] E519(O31)·E520 실제 클라이언트 실측. 이번 빌드 앱을 WebDriver로 켜고 실제 curl로
//  ① gzip·br·deflate 응답을 풀면 원래 글자
//  ② br 1GiB 폭탄을 풀면 "1MiB에서 멈춤"이 클릭 뒤 1,000ms 안, 앱 작업 집합이 풀기 전보다 +20MiB 이하(풀고 1초 뒤)
//  ③ URL 복사 뒤 Get-Clipboard = 그 URL
//  E520 [탐색]: gzip 1GiB 폭탄 풀기의 클릭→표시 시간과 작업 집합 증가
//  진단: 1MiB 글자 본문 복사 — 복사 상태 글자와 클립보드 길이를 시간에 따라
// 클립보드는 시작 때 저장하고 끝에 되돌린다.
// 실행: node scripts/probe/app2-real.mjs
import http from 'node:http';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { build, launchApp, freePort, waitFor, curl } from '../../test/core/_app.mjs';

// maxBuffer: 1MiB 글자의 base64(약 1.4MB)가 spawnSync 기본 상한(1MiB)에 잘리지 않게 — 처음 실행에서 791,424자로 잘려 보였다
const ps = (cmd) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.trim();
const getClip = () => Buffer.from(ps('$t = Get-Clipboard -Raw; if ($null -eq $t) { "" } else { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t)) }'), 'base64').toString('utf8');
const setClip = (s) => ps(`Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(s).toString('base64')}')))`);
const ws = (port) => Number(ps(`(Get-CimInstance Win32_Process -Filter "Name='sumun.exe'" | Where-Object { $_.CommandLine -like '*--port=${port}*' } | ForEach-Object { (Get-Process -Id $_.ProcessId).WorkingSet64 } | Measure-Object -Sum).Sum`));

async function gzipZeros(mib) {
  const g = zlib.createGzip();
  const out = [];
  g.on('data', (c) => out.push(c));
  const z = Buffer.alloc(1 << 20);
  for (let i = 0; i < mib; i++) if (!g.write(z)) await new Promise((r) => g.once('drain', r));
  g.end();
  await new Promise((r) => g.on('end', r));
  return Buffer.concat(out);
}
async function brZeros(mib) {
  const g = zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 } });
  const out = [];
  g.on('data', (c) => out.push(c));
  const z = Buffer.alloc(1 << 20);
  for (let i = 0; i < mib; i++) if (!g.write(z)) await new Promise((r) => g.once('drain', r));
  g.end();
  await new Promise((r) => g.on('end', r));
  return Buffer.concat(out);
}

const BODY = {
  '/gz': [zlib.gzipSync(Buffer.from('real-gzip-mark '.repeat(10))), 'gzip'],
  '/br': [zlib.brotliCompressSync(Buffer.from('real-br-mark '.repeat(10))), 'br'],
  '/df': [zlib.deflateSync(Buffer.from('real-deflate-mark '.repeat(10))), 'deflate'],
  '/bomb-br': [await brZeros(1024), 'br'],
  '/bomb-gz': [await gzipZeros(1024), 'gzip'],
  '/big': [Buffer.from('a'.repeat(1024 * 1024 - 16) + 'END-MARK-REAL-XX'), null],
};
console.log(`폭탄 크기: br 1GiB → ${BODY['/bomb-br'][0].length}B, gzip 1GiB → ${BODY['/bomb-gz'][0].length}B`);
const srv = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const [b, enc] = BODY[req.url] ?? [Buffer.from('ok'), null];
    res.writeHead(200, { 'content-length': b.length, ...(enc ? { 'content-encoding': enc } : {}) });
    res.end(b);
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;
const exe = build();
const saved = getClip();
const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const P = await freePort();
const app = await launchApp(exe, String(P));
const q = (css) => app.script(`const e = document.querySelector(${JSON.stringify(css)}); return e ? e.textContent : null;`);
const pick = (n) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(n)})); if (!e) return false; e.click(); return true;`);
const DEC = 'button[data-action="decompress"][data-side="resp"]';
async function open(p) {
  await pick(p);
  await waitFor(async () => (await app.script('return document.querySelector("[data-detail] p")?.textContent ?? ""')).includes(p) && (await q('[data-detail-body="resp"]')) != null, 5000, `${p} 상세`);
}
async function decode(p, want) {
  await open(p);
  await waitFor(async () => (await q(DEC)) != null, 5000, `${p} 버튼`);
  const t = Date.now();
  await app.click(DEC);
  let st = '';
  await waitFor(async () => { st = (await q('[data-decoded-state="resp"]')) ?? ''; return st.includes(want); }, 10000, `${p} ${want}`).catch(() => {});
  return { ms: Date.now() - t, st, text: (await q('pre[data-decoded="resp"]')) ?? '' };
}
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  for (const p of Object.keys(BODY)) await curl(['-x', `http://127.0.0.1:${P}`, `http://127.0.0.1:${D}${p}`]);
  await waitFor(async () => { const r = await app.rows(); return Object.keys(BODY).every((p) => r.some((t) => t.includes(p))); }, 5000, '줄');

  const g = await decode('/gz', '풀었음');
  const b = await decode('/br', '풀었음');
  const f = await decode('/df', '풀었음');
  check('① gzip·br·deflate', g.text.includes('real-gzip-mark') && b.text.includes('real-br-mark') && f.text.includes('real-deflate-mark'), `"${g.st}" / "${b.st}" / "${f.st}"`);

  for (const [p, name, judged] of [['/bomb-br', 'br 1GiB', true], ['/bomb-gz', 'gzip 1GiB (E520 탐색)', false]]) {
    await open(p);
    await new Promise((r) => setTimeout(r, 1000));
    const before = ws(P);
    const r = await decode(p, '1MiB에서 멈춤');
    await new Promise((res) => setTimeout(res, 1000));
    const after = ws(P);
    const dMiB = (after - before) / 1048576;
    const line = `"${r.st}", 클릭→표시 ${r.ms}ms, 작업 집합 ${(before / 1048576).toFixed(1)} → ${(after / 1048576).toFixed(1)}MiB (${dMiB >= 0 ? '+' : ''}${dMiB.toFixed(1)}MiB)`;
    if (judged) check(`② ${name}`, r.st.includes('1MiB에서 멈춤') && r.ms <= 1000 && dMiB <= 20, line);
    else console.log(`ℹ  ${name} — ${line}`);
  }

  // 진단: 풀기 시간이 어디서 드는지 — 명령(flow_detail) 자체 시간(decode false/true)과 화면의 base64 → 바이트 변환
  const diag = await app.asyncScript(`const done = arguments[arguments.length - 1];
    (async () => {
      const I = window.__TAURI_INTERNALS__;
      const id = Number([...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes('/bomb-gz')).dataset.flow);
      const out = {};
      for (const decode of [false, true, false, true]) {
        const t = performance.now();
        const v = await I.invoke('flow_detail', { id, decode });
        out['invoke ' + decode] = (out['invoke ' + decode] ?? '') + Math.round(performance.now() - t) + 'ms ';
        if (decode) {
          const t2 = performance.now();
          Uint8Array.from(atob(v.resp.b64), (c) => c.charCodeAt(0));
          Uint8Array.from(atob(v.resp_decoded.b64), (c) => c.charCodeAt(0));
          out['바이트 변환 2개 atob'] = Math.round(performance.now() - t2) + 'ms, 원래 ' + v.resp.b64.length + '자';
          const t3 = performance.now();
          Uint8Array.fromBase64(v.resp.b64);
          Uint8Array.fromBase64(v.resp_decoded.b64);
          out['바이트 변환 2개 fromBase64'] = Math.round(performance.now() - t3) + 'ms';
        }
      }
      return out;
    })().then(done, (e) => done(String(e)));`);
  console.log(`ℹ  진단 gzip 1GiB 풀기 시간: ${JSON.stringify(diag)}`);

  setClip('sentinel-real');
  await open('/gz');
  await app.click('button[data-action="copy"][data-copy="url"]');
  let c = '';
  await waitFor(async () => { c = getClip(); return c !== 'sentinel-real'; }, 5000, 'URL 복사').catch(() => {});
  check('③ URL 복사', c === `http://127.0.0.1:${D}/gz`, `클립보드 "${c}", 상태 "${await q('[data-copy-state]')}"`);

  // 진단: 1MiB 본문 복사
  await open('/big');
  const t = Date.now();
  await app.click('button[data-action="copy"][data-copy="resp-body"]');
  let clip = '';
  await waitFor(async () => { clip = getClip(); return clip.endsWith('END-MARK-REAL-XX'); }, 10000, '1MiB 복사').catch(() => {});
  console.log(`ℹ  진단 1MiB 복사 +${Date.now() - t}ms: 상태 "${await q('[data-copy-state]')}", 클립보드 길이 ${clip.length}, 끝 "${clip.slice(-16)}"`);
} finally {
  try { await app.close(); } finally { srv.close(); setClip(saved || ' '); }
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
process.exit(results.every(Boolean) ? 0 : 1);
