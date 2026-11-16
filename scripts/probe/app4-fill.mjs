// [APP-4] 실측: 바로 답하는 로컬 목적지로 요청 1,000개를 프록시에 보낼 때 걸리는 시간, 창의 마지막 줄 id와 가장 큰 id.
// 실행: node scripts/probe/app4-fill.mjs
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, sleep } from '../../test/core/_app.mjs';

const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const dport = server.address().port;
const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));

function sendMany(from, count, conc) {
  let next = from;
  const end = from + count;
  let errors = 0;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let got = '';
    k.on('data', (b) => { got += b.toString('latin1'); });
    k.on('error', () => { errors++; res(); });
    k.on('end', () => { k.destroy(); res(); });
    k.on('close', () => res());
    k.on('connect', () => k.write(`GET http://127.0.0.1:${dport}/r-${i} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n\r\n`));
  });
  const worker = async () => { while (next < end) await one(next++); };
  return Promise.all(Array.from({ length: conc }, worker)).then(() => errors);
}

try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  for (const conc of [1, 8, 32]) {
    const t = Date.now();
    const errors = await sendMany(conc * 10000, 300, conc);
    console.log(`동시 ${conc}: 300개 ${Date.now() - t}ms, 소켓 오류 ${errors}`);
  }
  await sleep(1000);
  console.log('창 줄 수, 마지막 줄 id, 가장 큰 id:', await app.script('const l = document.getElementById("flows"); return [l.childElementCount, Number(l.lastElementChild.dataset.flow), Math.max(...[...l.children].map((e) => Number(e.dataset.flow)))];'));
  console.log('상태:', await app.state());
} finally {
  server.close();
  await app.close();
}
