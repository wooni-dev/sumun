// [APP-3] 실측: 테스트의 준비 요청 네 개(127.0.0.1 GET, localhost POST, 404, [::1])가 창에 어떤 줄로 남는지 본다.
// 실행: node scripts/probe/app3-rows.mjs
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl, sleep } from '../../test/core/_app.mjs';

async function dest(host) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url.startsWith('/nf')) { res.writeHead(404); return res.end('nf'); }
      res.end(`dest:${req.url}`);
    });
  });
  await new Promise((r) => server.listen(0, host, r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
const d = await dest('127.0.0.1');
let d6 = null;
try {
  d6 = await dest('::1');
} catch (e) {
  console.log('::1 목적지 열기 실패', e.code);
}
const proxy = `http://127.0.0.1:${port}`;
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  console.log('a', await curl(['-x', proxy, `http://127.0.0.1:${d.port}/a-mark`]));
  console.log('b', await curl(['-x', proxy, '-X', 'POST', '-d', 'x', `http://localhost:${d.port}/b-mark`]));
  console.log('nf', await curl(['-x', proxy, `http://127.0.0.1:${d.port}/nf-mark`]));
  if (d6) console.log('v6', await curl(['-g', '-x', proxy, `http://[::1]:${d6.port}/v6-mark`]));
  // 실패 문구까지(-v의 마지막 줄들)
  if (d6) {
    const v = spawnSync('curl.exe', ['-g', '-v', '-s', '-m', '10', '-x', proxy, `http://[::1]:${d6.port}/v6-mark2`], { encoding: 'utf8' });
    console.log('v6 -v', v.status, v.stderr.split('\n').slice(-8).join('\n'));
  }
  // 같은 요청을 원시 소켓으로
  if (d6) {
    const out = await new Promise((res) => {
      const k = net.connect({ host: '127.0.0.1', port });
      let s = '';
      k.on('data', (b) => { s += b.toString('latin1'); });
      k.on('error', () => res(s));
      k.on('close', () => res(s));
      k.on('connect', () => k.write(`GET http://[::1]:${d6.port}/v6-raw HTTP/1.1\r\nHost: [::1]:${d6.port}\r\nConnection: close\r\n\r\n`));
      setTimeout(() => k.destroy(), 5000);
    });
    console.log('v6 raw', JSON.stringify(out.split('\r\n')[0]));
  }
  await sleep(1500);
  console.log('rows', JSON.stringify(await app.rows(), null, 1));
} finally {
  d.close();
  d6?.close();
  await app.close();
}
