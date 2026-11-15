// [CORE 검토] 한도·보관 상한을 실제 앱으로 확인한다: 요청 머리 시간(408), 동시 연결 수(503), 10,000건 상한, 256MiB 상한, 메모리.
// 실행: node scripts/review/core/review-limits.mjs
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, sleep, waitFor, check, results, raw, curlStat, sumunMem } from './lib.mjs';

const exe = build();

function hold(port, bytes) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    const h = { k, out: '', closedAt: null };
    k.on('error', () => {});
    k.on('data', (d) => { h.out += d.toString('latin1'); });
    k.on('close', () => { h.closedAt = Date.now(); });
    k.on('connect', () => { k.write(bytes); res(h); });
  });
}

async function pool(n, conc, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (i < n) { const j = i++; await fn(j); } }));
}

// ---- A: 머리 시간·동시 연결·10,000건 ----
{
  const P = await freePort();
  const app = await launchApp(exe, P);
  const held = [];
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
    // 이상한 입력 줄 표시(review-flow 5.4 재확인)
    for (const req of [`POST http://127.0.0.1:1/a HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n`, `GET http://127.0.0.1:1/a HTTP/1.1\r\n${Array.from({ length: 101 }, (_, i) => `H${i}: v`).join('\r\n')}\r\n\r\n`]) await raw(P, req);
    await sleep(800);
    check('A0 거절 줄 원문', null, await app.rows());

    const t0 = Date.now();
    const slowloris = await hold(P, 'GET http://127.0.0.1:1/ HTTP/1.1\r\nHost: x\r\n');
    for (let i = 0; i < 999; i++) held.push(await hold(P, 'G'));
    await sleep(1000);
    const extra = await raw(P, 'GET http://127.0.0.1:1/ HTTP/1.1\r\nHost: x\r\n\r\n', 3000);
    check('A1 동시 연결 1000개를 쓰는 중 1001번째는 503', extra.first.startsWith('HTTP/1.1 503'), extra.first);
    await waitFor(async () => slowloris.closedAt, 40000, '머리 시간 초과로 닫힘').catch(() => {});
    check('A2 머리를 다 보내지 않는 연결은 30초 뒤 408', slowloris.out.startsWith('HTTP/1.1 408') && slowloris.closedAt && slowloris.closedAt - t0 >= 29000 && slowloris.closedAt - t0 < 36000, { first: slowloris.out.split('\r\n')[0], ms: slowloris.closedAt && slowloris.closedAt - t0 });
    for (const h of held) h.k.destroy();
    await sleep(1500);
    const again = await raw(P, 'GET / HTTP/1.1\r\n\r\n');
    check('A3 연결을 놓으면 다시 받음', again.first.startsWith('HTTP/1.1 400'), again.first);
    const busyRows = (await app.rows()).filter((t) => t.includes('busy'));
    check('A4 503(busy)도 줄로 남음', busyRows.length >= 1, busyRows.slice(0, 2));

    // 10,000건 상한: 빠른 거절 요청 10,100개
    const before = (await app.rows()).length;
    const t1 = Date.now();
    await pool(10100, 48, () => raw(P, 'GET / HTTP/1.1\r\n\r\n', 3000));
    const blastMs = Date.now() - t1;
    await sleep(3000);
    const st = await app.state();
    const n = await app.script('return document.querySelectorAll("[data-flow]").length;');
    const ids = await app.script('const a=[...document.querySelectorAll("[data-flow]")].map(e=>+e.dataset.flow); return [Math.min(...a), Math.max(...a)];');
    const m = /지운 기록 (\d+)건/.exec(st);
    const total = before + 10100;
    check('A5 10,000건 상한: 창 10,000줄·지운 기록 = 전체-10,000', n === 10000 && m && Number(m[1]) === total - 10000, { before, total, windowRows: n, ids, state: st, blastMs });
    check('A6 메모리(10,000줄 뒤)', null, sumunMem());
  } catch (e) {
    check('A 스크립트 오류', false, String(e?.stack ?? e));
  } finally {
    for (const h of held) h.k.destroy();
    await app.close().catch((e) => console.log('close 오류', String(e)));
  }
}

// ---- B: 256MiB 상한 ----
{
  const P = await freePort();
  const D = await freePort();
  const MiB = 1024 * 1024;
  const resp = Buffer.alloc(MiB, 0x79);
  const dest = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => { res.writeHead(200, { 'Content-Length': resp.length }); res.end(resp); });
  });
  await new Promise((r) => dest.listen(D, '127.0.0.1', r));
  const file = path.join(os.tmpdir(), `sumun-review-1mib-${process.pid}.bin`);
  fs.writeFileSync(file, Buffer.alloc(MiB, 0x7a));
  const app = await launchApp(exe, P);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
    const mem0 = sumunMem();
    const codes = {};
    await pool(160, 8, async (i) => {
      const r = await curlStat(['-x', `http://127.0.0.1:${P}`, '--data-binary', `@${file}`, `http://127.0.0.1:${D}/b${i}`]);
      codes[r.code] = (codes[r.code] ?? 0) + 1;
    });
    await sleep(2000);
    const st = await app.state();
    const m = /지운 기록 (\d+)건/.exec(st);
    const n = await app.script('return document.querySelectorAll("[data-flow]").length;');
    // 줄마다 요청 1MiB + 응답 1MiB 보관 ≈ 2MiB → 256MiB면 약 127줄 보관, 160줄 중 약 33줄 지움 [추측]
    check('B1 256MiB 상한: 160×(1MiB+1MiB) 뒤 지운 기록 > 0', codes['200'] === 160 && m && Number(m[1]) >= 25 && Number(m[1]) <= 45, { codes, state: st, windowRows: n });
    check('B2 창 줄은 코어가 크기로 지운 줄도 남음(문서화된 한계)', null, `창 ${n}줄`);
    check('B3 메모리(전 → 후, Id Private WorkingSet)', null, `${mem0} → ${sumunMem()}`);
  } catch (e) {
    check('B 스크립트 오류', false, String(e?.stack ?? e));
  } finally {
    await app.close().catch((e) => console.log('close 오류', String(e)));
    dest.close();
    fs.rmSync(file, { force: true });
  }
}
console.log(`\n합계: PASS ${results.filter((r) => r.pass === true).length}, FAIL ${results.filter((r) => r.pass === false).length}, INFO ${results.filter((r) => r.pass === null).length}`);
process.exit(0);
