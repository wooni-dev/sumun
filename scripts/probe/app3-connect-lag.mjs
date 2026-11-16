// [APP-3] 실측 E531: 상태 200 필터를 건 채 CONNECT 터널이 200을 받은 뒤 그 줄이 창에 보이기까지(ms), 5번.
// 실행: node scripts/probe/app3-connect-lag.mjs
import net from 'node:net';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
const target = net.createServer((k) => k.on('error', () => {}));
await new Promise((r) => target.listen(0, '127.0.0.1', r));
const tport = target.address().port;
const lags = [];
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  await app.script(`const s = (q, v) => { const e = document.querySelector(q); e.value = v; };
    s('input[data-filter="host"]', ''); s('input[data-filter="method"]', ''); s('input[data-filter="status"]', '200');
    document.querySelector('button[data-action="filter"]').click(); return true;`);
  await waitFor(async () => (await app.script('return document.querySelector("[data-filter-state]").textContent')) === '필터: 상태 200', 5000, '필터 적용');
  for (let i = 0; i < 5; i++) {
    const before = (await app.rows()).filter((t) => t.startsWith('CONNECT ')).length;
    const k = net.connect({ host: '127.0.0.1', port });
    let got = '';
    let tOk = 0;
    k.on('data', (b) => { got += b.toString('latin1'); if (!tOk && got.startsWith('HTTP/1.1 200')) tOk = Date.now(); });
    k.on('error', () => {});
    await new Promise((r) => k.on('connect', r));
    k.write(`CONNECT 127.0.0.1:${tport} HTTP/1.1\r\nHost: 127.0.0.1:${tport}\r\n\r\n`);
    await waitFor(async () => tOk > 0, 5000, 'CONNECT 200');
    await waitFor(async () => (await app.rows()).filter((t) => t.startsWith('CONNECT ')).length > before, 5000, 'CONNECT 줄');
    lags.push(Date.now() - tOk);
    k.destroy();
  }
  console.log('CONNECT 200 → 줄(ms):', lags.join(', '));
} finally {
  target.close();
  await app.close();
}
