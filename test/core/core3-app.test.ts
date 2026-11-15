// [CORE-3] 실제 앱(이번 빌드 sumun.exe)을 WebDriver로 켜고, CONNECT 터널 줄이 시작 때 생기고 끝날 때 같은 줄에 크기가 채워지는지 본다.
// 사례: docs/ai/core3-cases.md T6·T7, 결정 K4(위·아래 따로)·K6(같은 줄을 바꿔 보임).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, sleep } from './_app.mjs';

test('T7·K6: 터널 줄은 시작 때 하나 생기고, 끝나면 같은 줄에 ↑4B ↓6B가 채워진다(줄 수 그대로)', async () => {
  const exe = build();
  // 목적지: "ping"을 받으면 "pong!!"으로 답하고, 클라이언트가 닫으면 닫는다
  const dest = net.createServer((k) => {
    k.on('error', () => {});
    k.on('data', (d) => { if (d.toString('latin1').includes('ping')) k.write('pong!!'); });
    k.on('end', () => k.end());
  });
  await new Promise((r) => dest.listen(0, '127.0.0.1', r));
  const D = dest.address().port;
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const target = `127.0.0.1:${D}`;
    const k = net.connect({ host: '127.0.0.1', port });
    let got = '';
    let closed = false;
    k.on('error', () => {});
    k.on('data', (d) => { got += d.toString('latin1'); });
    k.on('close', () => { closed = true; });
    await new Promise((res) => k.on('connect', res));
    k.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    await waitFor(async () => got.includes('\r\n\r\n'), 5000, 'CONNECT 응답 머리');
    assert.match(got.split('\r\n')[0], /^HTTP\/1\.1 200/, `CONNECT 응답: ${got.split('\r\n')[0]}`);
    const mine = async () => (await app.rows()).filter((t) => t.includes(`CONNECT ${target}`));
    // 긍정 전제: 끝나기 전에 줄이 이미 있고, 크기는 아직 없다
    await waitFor(async () => (await mine()).length === 1, 3000, `CONNECT ${target} 줄(열린 동안)`);
    assert.ok(!(await mine())[0].includes('↑'), `열린 동안에는 크기 없음: ${JSON.stringify(await mine())}`);
    const before = (await app.rows()).length;
    k.write('ping');
    await waitFor(async () => got.endsWith('pong!!'), 3000, 'pong!!');
    k.end();
    await waitFor(async () => closed, 3000, '터널 닫힘');
    await waitFor(async () => (await mine())[0]?.includes('↑4B'), 3000, '같은 줄에 ↑4B');
    const rows = await mine();
    assert.equal(rows.length, 1, `터널 줄은 하나: ${JSON.stringify(rows)}`);
    assert.ok(rows[0].includes('↓6B'), `↓6B: ${rows[0]}`);
    assert.match(rows[0], /\d+ms/, `걸린 시간: ${rows[0]}`);
    assert.equal((await app.rows()).length, before, '전체 줄 수 그대로');
    await sleep(100);
  } finally {
    // [INFRA-18] app.close가 실패해도 서버는 닫는다
    try { await app.close(); } finally { dest.close(); }
  }
});
