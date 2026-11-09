// [SEC-5 검토] 지금 코드(127.0.0.1만)에 "::1 같은 포트 → 127.0.0.1로 그대로 잇는 중계"를 붙여 새 규칙을 흉내 낸다(src는 바꾸지 않음).
// ::1로 들어오는 요청이 기존 검사(루프·대시보드 Host·Origin)와 맞는지 본다. 외부 네트워크 없음(목적지는 루프백뿐).
// 실행: node scripts/probe/sec5-review/v6-v6-path.ts
import net from 'node:net';
import http from 'node:http';
import { startProxy } from '../../../src/proxy/server.ts';
import { startDashboard } from '../../../src/dashboard/server.ts';
import { createStore } from '../../../src/store/store.ts';

const relay6 = (port: number) =>
  new Promise<net.Server>((resolve) => {
    const s = net.createServer((c) => {
      const u = net.connect(port, '127.0.0.1');
      c.pipe(u).pipe(c);
      c.on('error', () => u.destroy());
      u.on('error', () => c.destroy());
    });
    s.listen(port, '::1', () => resolve(s));
  });
const raw = (host: string, port: number, text: string) =>
  new Promise<string>((resolve) => {
    const s = net.connect(port, host, () => s.write(text));
    let b = '';
    s.on('data', (d) => (b += d));
    s.on('close', () => resolve(b.split('\r\n')[0]));
    s.on('error', (e: any) => resolve(e.code));
    s.setTimeout(3000, () => (s.destroy(), resolve(`TIMEOUT ${b.split('\r\n')[0]}`)));
  });

console.log('URL 정규화:', ['[0::]', '[0:0:0:0:0:0:0:0]', '[::]', '[::0]', '[0::1]'].map((h) => `${h} → ${new URL(`http://${h}:1/`).hostname}`).join(', '));

const flows: any[] = [];
const store = createStore();
const dash = await startDashboard({ store, port: 0 });
const proxy = await startProxy({ port: 0, tunnel: true, dashboardPort: dash.port, onFlow: (f) => flows.push(f) });
const r1 = await relay6(proxy.port);
const r2 = await relay6(dash.port);
const P = proxy.port, D = dash.port;
try {
  for (const t of [`http://[::1]:${P}/`, `http://[::]:${P}/`, `http://[0::]:${P}/`, `http://0.0.0.0:${P}/`, `http://localhost:${P}/`]) {
    const before = flows.length;
    const line = await raw('::1', P, `GET ${t} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    await new Promise((r) => setTimeout(r, 200));
    console.log('프록시(::1로 접속) 평문', t, '→', line, '| 기록', flows.length - before, flows.slice(before).map((f) => f.error?.code ?? f.response?.status).join(','));
  }
  for (const t of [`[::1]:${P}`, `[::]:${P}`, `[::1]:${D}`, `[::]:${D}`]) {
    console.log('프록시(::1로 접속) CONNECT', t, '→', await raw('::1', P, `CONNECT ${t} HTTP/1.1\r\nHost: ${t}\r\n\r\n`));
  }
  for (const t of [`http://[::]:${D}/`, `http://[::1]:${D}/`]) console.log('프록시 평문 대시보드', t, '→', await raw('127.0.0.1', P, `GET ${t} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
  // 대시보드에 ::1로 직접
  const cases: [string, Record<string, string>][] = [
    ['Host localhost', { host: `localhost:${D}` }],
    ['Host [::1]', { host: `[::1]:${D}` }],
    ['Host 127.0.0.1 + Origin [::1]', { host: `127.0.0.1:${D}`, origin: `http://[::1]:${D}` }],
    ['Host localhost + Origin localhost', { host: `localhost:${D}`, origin: `http://localhost:${D}` }],
  ];
  for (const [name, headers] of cases) {
    const st = await new Promise<number | string>((resolve) => {
      const q = http.request({ host: '::1', port: D, path: '/', headers, agent: false }, (res) => (res.resume(), resolve(res.statusCode!)));
      q.on('error', (e: any) => resolve(e.code));
      q.end();
    });
    console.log('대시보드 ::1 직접', name, '→', st);
  }
} finally {
  r1.close();
  r2.close();
  await proxy.close();
  await dash.close();
}
