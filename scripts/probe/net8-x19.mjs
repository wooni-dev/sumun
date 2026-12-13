// [NET-8] 실측(범위 밖 원인 찾기): test/app/app4-batch-regression.test.ts X19가 "120000ms 안에 보이지 않음: 11000줄"로 실패할 때
// 실제 디버그 앱이 그 시간 동안 어디까지 가는지(창 줄 수·지운 기록·보낸 요청 끝난 시각). 테스트와 같은 길(launchApp·같은 보냄)을 쓴다.
// 실행: node scripts/probe/net8-x19.mjs  — 10초마다 한 줄, 180초 뒤 끝냄.
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, sleep } from '../../test/core/_app.mjs';

const t0 = Date.now();
const at = () => ((Date.now() - t0) / 1000).toFixed(1);
const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
server.keepAliveTimeout = 1;
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const dport = server.address().port;

function sendMany(port, count, conc = 32) {
  let next = 0;
  let done = 0;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    const fin = () => { done++; res(); };
    k.on('data', () => {});
    k.on('error', fin);
    k.on('end', () => { k.destroy(); });
    k.on('close', fin);
    k.on('connect', () => k.write(`GET http://127.0.0.1:${dport}/b-${i} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n\r\n`));
  });
  const worker = async () => { while (next < count) await one(next++); };
  return { all: Promise.all(Array.from({ length: conc }, worker)), done: () => done };
}

const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  console.log(`${at()}s 켜짐 port=${port}`);
  // 2판: 테스트와 같은 MutationObserver(#flows childList)를 단다
  await app.script(`window.__mb = { calls: 0, max: 0, added: 0 };
      new MutationObserver((ms) => { let n = 0; for (const m of ms) { n += m.addedNodes.length + m.removedNodes.length; window.__mb.added += m.addedNodes.length; }
        window.__mb.calls++; if (n > window.__mb.max) window.__mb.max = n; }).observe(document.getElementById('flows'), { childList: true });
      return true;`);
  const s = sendMany(port, 11000);
  let sentAt = null;
  s.all.then(() => { sentAt = at(); });
  for (let i = 0; i < 18; i++) {
    await sleep(10000);
    const count = await app.script('return document.getElementById("flows").childElementCount').catch((e) => `오류 ${e.message}`);
    const st = await app.state().catch((e) => `오류 ${e.message}`);
    const mb = await app.script('return window.__mb;').catch((e) => `오류 ${e.message}`);
    console.log(`${at()}s 끝난 요청 ${s.done()} · 보냄 끝 ${sentAt ?? '-'} · 창 줄 ${count} · 관찰 ${JSON.stringify(mb)} · 상태 ${String(st).replace(/\s+/g, ' ').slice(0, 70)}`);
  }
} finally {
  server.closeAllConnections();
  server.close();
  await app.close();
  console.log(`${at()}s 끝`);
}
