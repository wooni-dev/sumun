// [CORE-1] W4 원인 실측: 창에서 location.href 이동과 window.open을 따로 해 보고 외부 서버가 받은 요청을 기록한다.
// 실행: node scripts/probe/core1-nav.mjs   (먼저 cargo build. 127.0.0.1·::1만 쓴다)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp, freePort, waitFor, sleep, rawServer } from '../../test/core/_app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = path.join(ROOT, 'target', 'debug', 'sumun.exe');
const page = `HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 13\r\nConnection: close\r\n\r\n<p>outside</p>`;

for (const step of ['location', 'open', 'anchor-click']) {
  const x = await rawServer('127.0.0.1', await freePort(), () => page);
  const app = await launchApp(exe, String(await freePort()));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    let r;
    if (step === 'location') r = await app.script(`location.href = 'http://127.0.0.1:${x.port}/page'; return 'set';`);
    if (step === 'open') r = await app.script(`return String(window.open('http://127.0.0.1:${x.port}/w'));`);
    if (step === 'anchor-click') r = await app.script(`const a = document.createElement('a'); a.href = 'http://127.0.0.1:${x.port}/a'; document.body.append(a); a.click(); return 'clicked';`);
    await sleep(2000);
    const origin = await app.script('return location.origin;').catch((e) => `ERR ${e.message.slice(0, 80)}`);
    console.log(`${step}: 결과=${r} 출처=${origin} 외부 요청=${JSON.stringify(x.requests)}`);
  } finally {
    await app.close().catch((e) => console.log(`close: ${e.message}`));
    await x.close();
  }
}
