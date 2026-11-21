// [INFRA-29] 실측: X19 대리 지표(test/app/app4-batch-regression.test.ts)와 같은 흐름에서 MutationObserver 콜백마다
// (추가, 삭제)를 따로 기록한다. --load면 CPU 코어 수만큼 바쁜 node 자식을 띄운 채 잰다(전체 npm test 부하 흉내).
// 실행: node scripts/probe/infra29/batch.mjs [--load]
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { build, launchApp, freePort, waitFor, sleep } from '../../../test/core/_app.mjs';

const load = process.argv.includes('--load');
const hogs = load ? Array.from({ length: os.cpus().length }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' })) : [];

async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
  server.keepAliveTimeout = 1;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}
function sendMany(port, dport, count, conc = 32) {
  let next = 0;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('data', () => {});
    k.on('error', () => res());
    k.on('end', () => { k.destroy(); res(); });
    k.on('close', () => res());
    k.on('connect', () => k.write(`GET http://127.0.0.1:${dport}/b-${i} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n\r\n`));
  });
  const worker = async () => { while (next < count) await one(next++); };
  return Promise.all(Array.from({ length: conc }, worker));
}
const evictedOf = (s) => Number(/ · 지운 기록 (\d+)건/.exec(s ?? '')?.[1] ?? 0);

const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
const d = await dest();
const N = 11000;
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  await app.script(`window.__mb = { calls: 0, over: 0, worst: null, maxDel: 0, maxAdd: 0 };
    new MutationObserver((ms) => { let a = 0, r = 0; for (const m of ms) { a += m.addedNodes.length; r += m.removedNodes.length; }
      const b = window.__mb; b.calls++; if (a + r > 1000) b.over++; if (!b.worst || a + r > b.worst.sum) b.worst = { sum: a + r, add: a, del: r, call: b.calls };
      if (r > b.maxDel) b.maxDel = r; if (a > b.maxAdd) b.maxAdd = a; }).observe(document.getElementById('flows'), { childList: true });
    return true;`);
  const t0 = Date.now();
  await sendMany(port, d.port, N);
  const count = () => app.script('return document.getElementById("flows").childElementCount');
  await waitFor(async () => (await count()) >= 10000 && evictedOf(await app.state()) >= N - 10000, 180000, `${N}줄`);
  await sleep(600);
  const mb = await app.script('return window.__mb;');
  console.log(JSON.stringify({ load, hogs: hogs.length, ms: Date.now() - t0, ...mb }));
} finally {
  for (const h of hogs) h.kill();
  d.close();
  await app.close();
}
