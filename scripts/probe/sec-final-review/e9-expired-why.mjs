// SEC 최종 검토 실측 9: e8의 간헐 unreachable 원인 — https.request를 감싸(소스는 그대로) 목적지 요청의 'error' code·소켓 authorizationError·secureConnect 여부를 찍는다.
// 사용: node scripts/probe/sec-final-review/e9-expired-why.mjs
import https from 'node:https';
const orig = https.request;
https.request = function (...a) {
  const r = orig.apply(this, a);
  let sock;
  r.once('socket', (s) => (sock = s));
  r.on('error', (e) => console.log(`   [목적지 error] code=${e.code} name=${e.name} msg=${String(e.message).slice(0, 70)} authorizationError=${sock?.authorizationError ?? '(없음)'} sockConnecting=${sock?.connecting}`));
  return r;
};
const os = await import('node:os');
const path = await import('node:path');
const { execFile } = await import('node:child_process');
const { startProxy } = await import('../../../src/proxy/server.ts');
const { loadOrCreateCA } = await import('../../../src/ca/ca.ts');
const dir = path.join(os.tmpdir(), 'sumun-sec-final', 'localappdata-e7', 'sumun', 'ca');
const ca = await loadOrCreateCA(dir);
const flows = [];
const p = await startProxy({ port: 0, tunnel: true, ca, onFlow: (f) => flows.push(f) });
const curl = (url) => new Promise((res) => execFile('curl', ['-s', '-o', os.devNull, '-w', '%{http_code}', '--max-time', '15', '-x', `http://127.0.0.1:${p.port}`, '--cacert', path.join(dir, 'ca-cert.pem'), '--ssl-no-revoke', url], (e, out) => res(out)));
for (let i = 0; i < 6; i++) {
  const n = flows.length;
  console.log(`#${i + 1} curl → ${await curl('https://expired.badssl.com/')}`);
  await new Promise((r) => setTimeout(r, 300));
  for (const f of flows.slice(n)) console.log(`   [기록] ${f.request.method} ${JSON.stringify(f.error)} ${JSON.stringify(f.tls ?? null)}`);
}
await p.close();
