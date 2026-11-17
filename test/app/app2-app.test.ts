// [APP-2] 실제 앱(이번 빌드 sumun.exe): 압축 풀어 보기·복사. 사례 docs/ai/app-cases.md X12·X13, 결정 Z3·Z5·Z6, 오탐 Y5·Y12.
// 복사 확인은 Windows 클립보드를 읽는다(PowerShell Get-Clipboard). 시작 때 클립보드 글자를 저장하고 끝에 되돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import zlib from 'node:zlib';
import { build, launchApp, freePort, waitFor, curl } from '../core/_app.mjs';

const MARK = 'unzipped-mark-app2 '.repeat(20);
const GZ = zlib.gzipSync(Buffer.from(MARK));
const DF = zlib.deflateSync(Buffer.from('deflated-mark-app2 '.repeat(20)));
const BR = zlib.brotliCompressSync(Buffer.from('brotli-mark-app2 '.repeat(20)));
// Node createBrotliCompress(품질 5, LGWIN 24)에 0바이트 1GiB — 809바이트 (test/app/decode.rs와 같음)
const BR_BOMB = Buffer.from('z///fwAkAOKxQHLv//n//w+ABEAcFoDu/T////8BkACIwwLQvf/n//8/ABIAcVgAuvf//P//B0ACIA4LQPf+n////wBIAMRhAeje//P//x8ACYA4LADd+3/+//8DIAEQhwWge//P//9/ACQA4rAAdO//+f//D4AEQBwWgO79P////wGQAIjDAtC9/+f//z8AEgBxWAC69//8//8HQAIgDgtA9/6f////AEgAxGEB6N7/8///HwAJgDgsAN37f/7//wMgARCHBaB7/8///38AJADisAB07//5//8PgARAHBaA7v0/////AZAAiMMC0L3/5///PwASAHFYALr3//z//wdAAiAOC0D3/p////8ASADEYQHo3v/z//8fAAmAOCwA3ft//v//AyABEIcFoHv/z///fwAkAOKwAHTv//n//w+ABEAcFoDu/T////8BkACIwwLQvf/n//8/ABIAcVgAuvf//P//B0ACIA4LQPf+n////wBIAMRhAeje//P//x8ACYA4LADd+3/+//8DIAEQhwWge//P//9/ACQA4rAAdO//+f//D4AEQBwWgO79P////wGQAIjDAtC9/+f//z8AEgBxWAC69//8//8HQAIgDgtA9/6f////AEgAxGEB6N7/8///HwAJgDgsAN37f/7//wMgARCHBaB7/8///38AJADisAB07//5//8PgARAHBaA7v0/////AZAAiMMC0L3/5///PwASAHFYALr3//z//wdAAiAOC0D3/p////8ASADEYQHo3v/z//8fAAmAOCwA3ft//v//AyABEIcFoHv/z///fwAkAOKwAHTv//n//w+ABEAcFoDu/T////8BkACIwwLQvf/n//8/ABIAcVgAuvf//P//B0ACIA4LQPf+n////wBIAMRhAeje//P//x8ACYA4LADd+3/+//8DIAEQhwWge//P//9/ACQA4rAAdO//+f//D4AEQBwWgO79P////wGQAIjDAtC9/+f//z8AEgBxWAC69//8//8HQAIgDgtA9/6f////AEgAxGEB6N7/8///HwAJgDgsAN37f/7//wMgARCHBaB7/z8=', 'base64');
const CUT_SRC = Buffer.from(Array.from({ length: 20000 }, (_, i) => `line-${i} cut-mark-app2\n`).join(''));
const CUT = zlib.gzipSync(CUT_SRC).subarray(0, 20000);
const BIG = Buffer.from('a'.repeat(1024 * 1024 - 16) + 'END-MARK-APP2-XX');
const HIDDEN = Buffer.from('a\u202Eb-hidden-app2').toString('latin1');

// 0바이트 256MiB gzip(메모리에 256MiB를 만들지 않는다)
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

async function dest() {
  const GZ256 = await gzipZeros(256);
  const send = (res, body, enc, extra = {}) => { res.writeHead(200, { 'content-length': body.length, ...(enc ? { 'content-encoding': enc } : {}), ...extra }); res.end(body); };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/gz') return send(res, GZ, 'gzip');
      if (req.url === '/df') return send(res, DF, 'deflate');
      if (req.url === '/br') return send(res, BR, 'br');
      if (req.url === '/zstd') return send(res, Buffer.from('not-really-zstd'), 'zstd');
      if (req.url === '/bomb-br') return send(res, BR_BOMB, 'br');
      if (req.url === '/bomb-gz') return send(res, GZ256, 'gzip');
      if (req.url === '/cut') return send(res, CUT, 'gzip');
      if (req.url === '/hidden') return send(res, Buffer.from('hidden-body'), null, { 'x-hidden': HIDDEN });
      if (req.url === '/big') return send(res, BIG, null);
      res.end('ok');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

const x = (p) => `http://127.0.0.1:${p}`;
const pick = (app, needle) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)})); if (!e) return false; e.click(); return true;`);
const q = (app, css) => app.script(`const e = document.querySelector(${JSON.stringify(css)}); return e ? e.textContent : null;`);
const DEC = 'button[data-action="decompress"][data-side="resp"]';
const decState = (app) => q(app, '[data-decoded-state="resp"]');
const decoded = (app) => q(app, 'pre[data-decoded="resp"]');

// 줄을 고르고 상세(응답 본문)가 그려질 때까지
async function open(app, path) {
  await waitFor(async () => (await app.rows()).some((t) => t.includes(path)), 5000, `${path} 줄`);
  assert.equal(await pick(app, path), true);
  await waitFor(async () => (await q(app, '[data-detail-body="resp"]')) != null && (await app.script('return document.querySelector("[data-detail] p")?.textContent ?? ""')).includes(path), 5000, `${path} 상세`);
}

// 풀어 보기를 누르고 결과 문구가 나올 때까지의 시간(ms)
async function decompress(app, path, want) {
  await open(app, path);
  await waitFor(async () => (await q(app, DEC)) != null, 5000, `${path} 풀어 보기 버튼`);
  const t = Date.now();
  await app.click(DEC);
  await waitFor(async () => (await decState(app))?.includes(want), 10000, `${path} 결과 "${want}"`);
  return Date.now() - t;
}

function ps(cmd) {
  // [APP-2] 테스트 수정(사용자 허용 2026-11-16): maxBuffer — 1MiB 글자의 base64(약 1.4MB)가 기본 상한 1MiB에 잘렸다
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.stdout.trim();
}
const getClip = () => Buffer.from(ps('$t = Get-Clipboard -Raw; if ($null -eq $t) { "" } else { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t)) }'), 'base64').toString('utf8');
const setClip = (s) => ps(`Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(s).toString('base64')}')))`);

test('X12·Y5: gzip·deflate·br 응답을 풀어 보면 원래 글자, 원래 압축 바이트도 16진으로 남음, 모르는 방식은 "풀 수 없는 방식"', async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    for (const p of ['/gz', '/df', '/br', '/zstd', '/plain']) assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}${p}`])).code, '200', p);

    await decompress(app, '/gz', '풀었음');
    assert.equal((await decoded(app))?.includes('unzipped-mark-app2'), true, 'gzip 푼 글자');
    assert.equal((await q(app, '[data-detail-body="resp"]'))?.includes('1f 8b'), true, '원래 압축 바이트(1f 8b)는 16진으로 그대로');

    await decompress(app, '/df', '풀었음');
    assert.equal((await decoded(app))?.includes('deflated-mark-app2'), true, 'deflate 푼 글자');
    await decompress(app, '/br', '풀었음');
    assert.equal((await decoded(app))?.includes('brotli-mark-app2'), true, 'br 푼 글자');
    await decompress(app, '/zstd', '풀 수 없는 방식');

    await open(app, '/plain');
    assert.equal(await q(app, DEC), null, 'Content-Encoding 없는 응답에는 풀어 보기 버튼 없음');
  } finally {
    try { await app.close(); } finally { d.close(); }
  }
});

test('X12: 폭탄(br 1GiB·gzip 256MiB)은 1MiB에서 멈춤(작은 gzip 기준선 +1,500ms 안), 잘린 gzip은 앞부분 + "잘려서 끝까지 못 품", 앱은 계속 켜짐', async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    for (const p of ['/gz', '/bomb-br', '/bomb-gz', '/cut']) assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}${p}`])).code, '200', p);

    const base = await decompress(app, '/gz', '풀었음');
    const br = await decompress(app, '/bomb-br', '1MiB에서 멈춤');
    assert.equal(br <= base + 1500, true, `br 1GiB 폭탄 ${br}ms ≤ 기준선 ${base}ms + 1,500ms`);
    const g = await decompress(app, '/bomb-gz', '1MiB에서 멈춤');
    assert.equal(g <= base + 1500, true, `gzip 256MiB 폭탄 ${g}ms ≤ 기준선 ${base}ms + 1,500ms`);

    await decompress(app, '/cut', '잘려서 끝까지 못 품');
    assert.equal((await decoded(app))?.includes('line-0 cut-mark-app2'), true, '잘린 gzip의 앞부분은 보임');

    assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}/after`])).code, '200');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/after')), 5000, '폭탄 뒤에도 새 줄');
    assert.equal((await app.state()).includes('켜짐'), true, '켜짐 그대로');
  } finally {
    try { await app.close(); } finally { d.close(); }
  }
});

test('X13·Z5·Z6·Y12: 복사는 클릭 때만 — URL·헤더(숨은 문자 원래대로 + "숨은 문자 1개")·1MiB 본문·푼 글자', async () => {
  const saved = getClip();
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    for (const p of ['/hidden', '/big', '/gz']) assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}${p}`])).code, '200', p);
    setClip('sentinel-app2');
    assert.equal(getClip(), 'sentinel-app2', '전제: 클립보드를 읽고 쓸 수 있음');

    await open(app, '/hidden');
    assert.equal(getClip(), 'sentinel-app2', '상세를 열기만 하면 복사하지 않음');

    await waitFor(async () => (await q(app, 'button[data-action="copy"][data-copy="url"]')) != null, 5000, 'URL 복사 버튼');
    await app.click('button[data-action="copy"][data-copy="url"]');
    await waitFor(async () => (await q(app, '[data-copy-state]'))?.includes('복사함'), 5000, 'URL 복사함');
    assert.equal(getClip(), `http://127.0.0.1:${d.port}/hidden`, '복사한 URL');

    await waitFor(async () => (await q(app, 'button[data-action="copy"][data-copy="resp-headers"]')) != null, 5000, '헤더 복사 버튼');
    await app.click('button[data-action="copy"][data-copy="resp-headers"]');
    await waitFor(async () => (await q(app, '[data-copy-state]'))?.includes('숨은 문자 1개'), 5000, '"숨은 문자 1개" 알림');
    assert.equal(getClip().toLowerCase().includes('x-hidden: a\u202Eb-hidden-app2'), true, '헤더는 원래 글자(U+202E 그대로)');

    await open(app, '/big');
    await waitFor(async () => (await q(app, 'button[data-action="copy"][data-copy="resp-body"]')) != null, 5000, '본문 복사 버튼');
    await app.click('button[data-action="copy"][data-copy="resp-body"]');
    await waitFor(async () => getClip().endsWith('END-MARK-APP2-XX'), 10000, '1MiB 본문 복사 끝');
    assert.equal(getClip().length, 1024 * 1024, '1MiB 그대로');

    await decompress(app, '/gz', '풀었음');
    await waitFor(async () => (await q(app, 'button[data-action="copy"][data-copy="resp-decoded"]')) != null, 5000, '푼 글자 복사 버튼');
    await app.click('button[data-action="copy"][data-copy="resp-decoded"]');
    await waitFor(async () => getClip() === MARK, 5000, '푼 글자 복사');
  } finally {
    try { await app.close(); } finally { d.close(); setClip(saved || ' '); }
  }
});
