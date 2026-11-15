// [CORE-5b] 실제 앱(이번 빌드 sumun.exe): 창이 한 번에 받는 기록은 500건까지(N15), 이어 받아 700줄을 모두 그린다(V17).
// 사례: docs/ai/core5-cases.md V12·V17, 결정 N15. 줄은 원시 소켓의 해석 불가 요청(400 — 목적지 없음)으로 빠르게 만든다.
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

test('N15·V17: 기록 700줄 — flows_since 한 번은 500건, 이어 받으면 200건, 창에는 700줄 모두', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const codes = [];
    for (let i = 0; i < 700; i += 50) {
      codes.push(...(await Promise.all(Array.from({ length: 50 }, () => garbage(port)))));
    }
    assert.equal(codes.filter((c) => c === '400').length, 700, '700개 모두 400');
    await waitFor(async () => (await app.rows()).length >= 700, 20000, '창에 700줄');
    const [first, second] = await app.asyncScript(`
      const done = arguments[arguments.length - 1];
      const I = window.__TAURI_INTERNALS__;
      (async () => {
        const a = await I.invoke('flows_since', { after: 0 });
        const last = a.reduce((m, f) => Math.max(m, f.rev), 0);
        const b = await I.invoke('flows_since', { after: last });
        return [a.length, b.length];
      })().then(done, (e) => done([String(e), null]));
    `);
    assert.equal(first, 500, 'flows_since(0) 한 번은 500건');
    assert.equal(second, 200, '이어 받으면 나머지 200건');
    assert.equal((await app.rows()).length, 700, '창에는 700줄(중복 없음)');
  } finally {
    await app.close();
  }
});
