// [APP-6 검토 에이전트] 지금 sumun(target/debug/sumun.exe)이 루프백을 가리키는 여러 표기를 어떻게 처리하는지 curl -x로 본다.
// 대상 서버는 127.0.0.1:B와 [::1]:B(같은 포트)에 열고, 받은 요청을 센다. Chrome이 Sec-Fetch를 붙이지 않는 표기 위주.
// 사용: node scripts/probe/app6-review/sumun-hosts.mjs
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const EXE = path.join(ROOT, 'target', 'debug', 'sumun.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen({ host: '127.0.0.1', port: 0 }, () => { const p = s.address().port; s.close(() => r(p)); }); });
const NL = String.fromCharCode(10);
// spawnSync는 이벤트 루프를 막아 대상 서버가 답하지 못하므로 비동기로 실행한다. -g: [IPv6]를 글롭으로 보지 않게
const curl = (args) => new Promise((res) => {
  const c = spawn('curl.exe', ['-sS', '-g', '-m', '8', '-o', '-', '-w', NL + '%{http_code}', ...args]);
  let out = '';
  let err = '';
  c.stderr.setEncoding('utf8');
  c.stderr.on('data', (d) => { err += d; });
  c.stdout.setEncoding('utf8');
  c.stdout.on('data', (d) => { out += d; });
  c.on('close', () => {
    const i = out.lastIndexOf(NL);
    const tail = err ? ' curl오류=' + err.trim().split(NL).pop().trim() : '';
    res({ code: out.slice(i + 1).trim(), body: out.slice(0, i).slice(0, 60) + tail });
  });
});

const P = await freePort();
const B = await freePort();
const hits = [];
const mk = (host) => {
  const s = http.createServer((q, res) => { hits.push(`${host} ${q.method} ${q.url}`); res.end('B'); });
  return new Promise((r) => s.on('error', () => r(null)).listen({ host, port: B }, () => r(s)));
};
const s4 = await mk('127.0.0.1');
const s6 = await mk('::1');
console.log(`대상 서버: 127.0.0.1:${B} ${s4 ? '열림' : '실패'}, [::1]:${B} ${s6 ? '열림' : '실패'}`);
const app = spawn(EXE, [`--port=${P}`], { stdio: 'ignore' });
for (let i = 0; i < 60; i++) {
  const okConn = await new Promise((r) => { const k = net.connect({ host: '127.0.0.1', port: P }); k.on('connect', () => { k.destroy(); r(true); }); k.on('error', () => r(false)); });
  if (okConn) break;
  await sleep(250);
}
const hosts = ['127.0.0.1', '[::1]', '[::ffff:7f00:1]', '[::7f00:1]', '[::ffff:0:7f00:1]', '[64:ff9b::7f00:1]', '127.0.0.2', 'localhost', 'localhost.', 'a.localhost', '0.0.0.0', '2130706433', '127.1'];
try {
  for (const h of hosts) {
    hits.length = 0;
    const r = await curl(['-x', `http://127.0.0.1:${P}`, '-H', 'Sec-Fetch-Site: cross-site', '-H', 'Referer: http://evil.example/', `http://${h}:${B}/x`]);
    await sleep(150);
    console.log(`평문 ${h.padEnd(20)} → 프록시 응답 ${r.code} ${JSON.stringify(r.body)} | 대상 받음 ${hits.length} ${JSON.stringify(hits)}`);
  }
  // curl은 IPv6 리터럴 + 평문 프록시에서 자체 오류(27)를 내므로 Chrome과 같은 모양의 원시 요청으로 보낸다
  const raw = (h) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port: P });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(`GET http://${h}:${B}/raw HTTP/1.1\r\nHost: ${h}:${B}\r\nSec-Fetch-Site: cross-site\r\nReferer: http://evil.example/\r\n\r\n`));
    setTimeout(() => { k.destroy(); res(out); }, 8000);
  });
  for (const h of ['[::1]', '[::ffff:7f00:1]', '[::7f00:1]', '[::ffff:0:7f00:1]', '[64:ff9b::7f00:1]', '[::ffff:c0a8:101]']) {
    hits.length = 0;
    const out = await raw(h);
    await sleep(150);
    console.log(`원시 ${h.padEnd(20)} → ${JSON.stringify(out.split('\r\n')[0])} 본문 ${JSON.stringify(out.split('\r\n\r\n')[1]?.slice(0, 50))} | 대상 받음 ${hits.length} ${JSON.stringify(hits)}`);
  }
  // CONNECT(curl -p: 평문도 터널로) — 안의 헤더는 프록시가 못 본다
  for (const h of ['127.0.0.1', '[::1]', '[::ffff:7f00:1]', 'localhost']) {
    hits.length = 0;
    const r = await curl(['-p', '-x', `http://127.0.0.1:${P}`, `http://${h}:${B}/tunnel`]);
    await sleep(150);
    console.log(`CONNECT ${h.padEnd(17)} → 응답 ${r.code} ${JSON.stringify(r.body)} | 대상 받음 ${hits.length} ${JSON.stringify(hits)}`);
  }
} finally {
  spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  s4?.close();
  s6?.close();
}
