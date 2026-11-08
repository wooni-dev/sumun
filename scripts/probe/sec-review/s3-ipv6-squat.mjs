// [SEC 마무리 검토] S3: sumun이 127.0.0.1에만 열려 있을 때, 다른 프로그램이 같은 포트를 ::1·0.0.0.0·[::]에 열 수 있는지,
// 그리고 "localhost:<포트>"로 접속하는 클라이언트(curl -x, Node, Chrome)가 어느 쪽에 닿는지. 가짜는 이 스크립트 안의 다른 프로세스다.
// 외부 네트워크로 나가지 않는다(대상은 127.0.0.1:1 — 닫힌 포트).
// 실행: node scripts/probe/sec-review/s3-ipv6-squat.mjs
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { startApp, curl, log, sleep } from '../ui-final-review/_env.mjs';
import { launch, page } from '../ui-final-review/_cdp.mjs';

// 다른 프로세스에서 host:port에 listen 시도 → 결과 코드. 성공하면 'FAKE' 응답 서버로 남는다
function squat(host, port, kind) {
  const code = `
    const http = require('node:http');
    const s = http.createServer((q, r) => {
      if (${JSON.stringify(kind)} === 'dash') { r.writeHead(200, {'content-type':'text/html'}); r.end('<!doctype html><title>x</title><script>document.title = "FAKE-DASH saw " + location.hash;</script>'); }
      else { r.writeHead(200, {'content-type':'text/plain'}); r.end('FAKE-PROXY saw ' + q.method + ' ' + q.url + ' auth=' + (q.headers['proxy-authorization'] || '-')); }
    });
    s.on('connect', (q, sock) => { sock.end('HTTP/1.1 200 OK\\r\\n\\r\\nFAKE-CONNECT ' + q.url); });
    s.once('error', (e) => { console.log('ERR ' + e.code); process.exit(0); });
    s.listen(${port}, ${JSON.stringify(host)}, () => console.log('LISTENING'));
  `;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve) => {
    child.stdout.once('data', (d) => resolve({ result: String(d).trim(), kill: () => child.kill() }));
  });
}

const app = await startApp();
const kills = [];
try {
  log('ports', { proxy: app.proxyPort, dashboard: app.dashPort });
  for (const h of ['127.0.0.1', '0.0.0.0', '::', '::1']) {
    const r = await squat(h, app.proxyPort, 'proxy');
    log('squat-proxy-port', { host: h, result: r.result });
    if (r.result === 'LISTENING') kills.push(r.kill);
    else r.kill();
    if (h !== '::1' && r.result === 'LISTENING') {
      // 127.0.0.1로 가는 연결이 여전히 sumun인지 확인
      const c = await curl(['-x', `http://127.0.0.1:${app.proxyPort}`, 'http://127.0.0.1:1/']);
      log('after-squat-127', { host: h, out: c.out.slice(0, 80) });
    }
  }
  // localhost:<프록시 포트>로 프록시를 설정한 클라이언트
  const c1 = await curl(['-x', `http://localhost:${app.proxyPort}`, '-U', 'user:pass', 'http://127.0.0.1:1/']);
  log('curl -x localhost', { out: c1.out.slice(0, 120), err: c1.err.slice(0, 80) });
  const c2 = await curl(['-x', `http://127.0.0.1:${app.proxyPort}`, 'http://127.0.0.1:1/']);
  log('curl -x 127.0.0.1', { out: c2.out.slice(0, 120) });

  // 대시보드 포트의 ::1을 가짜가 차지 → 사용자가 localhost로 대시보드를 열면?
  const d = await squat('::1', app.dashPort, 'dash');
  log('squat-dash-::1', d.result);
  if (d.result === 'LISTENING') kills.push(d.kill);
  const nodeLocal = await new Promise((resolve) => {
    http.get({ host: 'localhost', port: app.dashPort, path: '/' }, (res) => {
      let b = '';
      res.on('data', (x) => (b += x));
      res.on('end', () => resolve(b.slice(0, 80)));
    }).on('error', (e) => resolve(`error ${e.code}`));
  });
  log('node http localhost:dash', nodeLocal);
  const b = await launch();
  try {
    const fakeToken = 'A'.repeat(43);
    const p = await page(b, `http://localhost:${app.dashPort}/#t=${fakeToken}`);
    log('chrome localhost:dash title', await p.eval('document.title'));
    const p2 = await page(b, `http://127.0.0.1:${app.dashPort}/#t=${fakeToken}`);
    log('chrome 127.0.0.1:dash title', await p2.eval('document.title'));
  } finally {
    await b.close();
  }
} finally {
  for (const k of kills) k();
  await app.stop();
  await sleep(300);
}
