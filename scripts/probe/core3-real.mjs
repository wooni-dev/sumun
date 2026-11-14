// [CORE-3] E477(O31)·E478 실제 클라이언트 실측.
//  이번 빌드 앱을 WebDriver로 켜고 실제 curl.exe -p(proxytunnel: CONNECT로 터널을 연 뒤 그 안에서 HTTP)로
//  ① 127.0.0.1:D 목적지 → 200·dest-ok, 목적지가 받은 요청에 Via 없음, 창의 CONNECT 줄 하나가 끝난 뒤 ↑B ↓B로 채워짐
//  ② 프록시 자신 → CONNECT 508, 창에 loop 줄
//  ③ [탐색] 127.0.0.1에만 열린 목적지를 localhost로(C10 — CORE-4 참고) 걸린 시간
// 실행: node scripts/probe/core3-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import http from 'node:http';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const seen = [];
const dest = http.createServer((req, res) => { seen.push({ method: req.method, url: req.url, via: req.headers.via ?? null }); req.resume(); req.on('end', () => res.end('dest-ok')); });
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
const D = dest.address().port;

function curlP(args) {
  return new Promise((res) => {
    const t = Date.now();
    const c = spawn('curl.exe', ['-s', '-m', '15', '-p', '-o', '-', '-w', '\n%{http_connect} %{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (exit) => {
      const i = out.lastIndexOf('\n');
      const [connect, code] = out.slice(i + 1).trim().split(' ');
      res({ exit, connect, code, body: out.slice(0, i), ms: Date.now() - t });
    });
  });
}

const P = await freePort();
const app = await launchApp(exe, String(P));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const x = ['-x', `http://127.0.0.1:${P}`];
  const a = await curlP([...x, `http://127.0.0.1:${D}/through-tunnel`]);
  console.log(`① curl -p → 127.0.0.1:${D}: exit ${a.exit}, CONNECT ${a.connect}, HTTP ${a.code}, body ${JSON.stringify(a.body)}, ${a.ms}ms`);
  console.log(`① 목적지가 받은 것: ${JSON.stringify(seen)}`);
  const row = async () => (await app.rows()).filter((t) => t.includes(`CONNECT 127.0.0.1:${D}`));
  const t0 = Date.now();
  await waitFor(async () => (await row())[0]?.includes('↑'), 5000, '터널 줄에 크기');
  console.log(`① 창의 터널 줄(curl 끝나고 ${Date.now() - t0}ms 안): ${JSON.stringify(await row())}`);

  const b = await curlP([...x, `http://127.0.0.1:${P}/self`]);
  console.log(`② curl -p → 프록시 자신: exit ${b.exit}, CONNECT ${b.connect}, HTTP ${b.code}`);
  await waitFor(async () => (await app.rows()).some((t) => t.includes(`CONNECT 127.0.0.1:${P}`) && t.includes('loop')), 3000, 'loop 줄');

  const c = await curlP([...x, `http://localhost:${D}/via-localhost`]);
  console.log(`③ [탐색] curl -p → localhost:${D}(127.0.0.1에만 열림): CONNECT ${c.connect}, HTTP ${c.code}, ${c.ms}ms`);
  console.log(`창 전체: ${JSON.stringify(await app.rows())}`);
} finally {
  await app.close();
  dest.close();
}
