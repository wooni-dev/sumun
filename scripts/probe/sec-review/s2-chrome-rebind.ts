// [SEC 마무리 검토] S2: 프록시를 거친 DNS 리바인딩을 실제 브라우저(headless Chrome)로.
// 공격자 페이지(127.0.0.2:S)와 피해 로컬 서비스(127.0.0.1:S)가 같은 포트를 쓴다. 프록시의 이름 해석(lookup)을 주입해
// "rebind.test"가 처음에는 공격자 주소, 그다음부터는 127.0.0.1로 풀리게 한다(TTL 0 리바인딩 DNS 흉내). 외부 DNS·인터넷을 쓰지 않는다.
// 브라우저 입장에서는 http://rebind.test:S 한 출처이므로 페이지가 fetch('/secret')의 응답을 읽을 수 있는지 본다.
// 같이 보는 것: 프록시 없이 Chrome이 공개 출처 → 루프백을 막는지(Local Network Access)는 여기서 볼 수 없다(공개 IP가 없음) — 비교는 [추측].
// 실행: node scripts/probe/sec-review/s2-chrome-rebind.ts
import http from 'node:http';
import { startProxy } from '../../../src/proxy/server.ts';
import { launch, page } from '../ui-final-review/_cdp.mjs';
import { freePort, sleep, log } from '../ui-final-review/_env.mjs';

const S = await freePort();
const listen = (srv: http.Server, host: string) => new Promise<void>((r, j) => (srv.once('error', j), srv.listen(S, host, () => r())));
const attacker = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>start</title><script>
    (async () => {
      for (let i = 0; i < 20; i++) {
        try { const t = await (await fetch('/secret?i=' + i, { cache: 'no-store' })).text(); if (t.includes('LOCAL-SECRET')) { document.title = 'STOLEN:' + t; return; } } catch (e) { document.title = 'ERR:' + e; }
        await new Promise((r) => setTimeout(r, 200));
      }
      document.title = 'NOT-STOLEN';
    })();
  </script>`);
});
const victim = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end(`LOCAL-SECRET host=${req.headers.host}`);
});
await listen(attacker, '127.0.0.2');
await listen(victim, '127.0.0.1');

let calls = 0;
const proxy = await startProxy({
  port: 0,
  tunnel: true,
  lookup: async (h) => (h === 'rebind.test' ? [{ address: calls++ === 0 ? '127.0.0.2' : '127.0.0.1', family: 4 }] : Promise.reject(Object.assign(new Error('no'), { code: 'ENOTFOUND' }))),
});
const b = await launch([`--proxy-server=127.0.0.1:${proxy.port}`]);
try {
  log('chrome', b.version);
  const p = await page(b, `http://rebind.test:${S}/`);
  const title = await p.waitFor(`document.title.startsWith('STOLEN') || document.title === 'NOT-STOLEN' ? document.title : ''`, 8000);
  log('result', { title, lookups: calls, problems: p.problems.slice(0, 5) });
} finally {
  await b.close();
  await proxy.close();
  attacker.closeAllConnections();
  victim.closeAllConnections();
  attacker.close();
  victim.close();
  await sleep(200);
}
