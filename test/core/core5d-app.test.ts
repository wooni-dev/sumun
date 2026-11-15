// [CORE-5d] 실제 앱(이번 빌드 sumun.exe): 기록 10,050줄 → 창은 10,000줄까지(가장 오래된 50개 없음), 상태 글자에 지운 기록 50건.
// 사례: docs/ai/core5-cases.md V9·V11, 결정 Q6·N14·S2·S3. 줄은 원시 소켓의 해석 불가 요청(400 — 목적지 없음)으로 빠르게 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { build, launchApp, freePort, waitFor } from './_app.mjs';

function garbage(port) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(''));
    k.on('close', () => res(out.split(' ')[1] ?? ''));
    k.on('connect', () => k.write('NOT-HTTP\r\n\r\n'));
  });
}

test('V9·V11·N14: 기록 10,050줄 — 창 10,000줄·가장 오래된 50개 없음·최근 줄 있음, 상태에 지운 기록 50건', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    let ok = 0;
    for (let i = 0; i < 10050; i += 50) {
      ok += (await Promise.all(Array.from({ length: 50 }, () => garbage(port)))).filter((c) => c === '400').length;
    }
    assert.equal(ok, 10050, '10,050개 모두 400');
    await waitFor(async () => (await app.state())?.includes('지운 기록 50건'), 10000, '상태에 지운 기록 50건');
    assert.ok((await app.state()).includes('켜짐'), '켜짐 그대로');
    const ids = await waitFor(async () => {
      const v = await app.script('return [...document.querySelectorAll("[data-flow]")].map((e) => Number(e.dataset.flow));');
      return v.includes(10050) ? v : null;
    }, 20000, '창에 가장 최근 줄(id 10050)');
    assert.equal(ids.length, 10000, '창 줄 10,000개');
    assert.equal(Math.min(...ids), 51, '가장 오래된 50개(id 1~50) 없음');
    assert.equal(new Set(ids).size, ids.length, '중복 없음');
  } finally {
    await app.close();
  }
});
