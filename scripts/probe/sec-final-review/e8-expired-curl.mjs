// SEC 최종 검토 실측 8: e1(curl)에서 expired.badssl.com이 unreachable로 기록된 원인 — 같은 startProxy를 curl(Schannel, 실제 클라이언트)로 여러 번.
// curl은 비동기로 띄운다(같은 프로세스의 프록시가 멈추지 않게). upstreamError가 없을 때는 기록 전체의 error·tls를 찍는다.
// 사용: node scripts/probe/sec-final-review/e8-expired-curl.mjs
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { startProxy } from '../../../src/proxy/server.ts';
import { loadOrCreateCA } from '../../../src/ca/ca.ts';

const dir = path.join(os.tmpdir(), 'sumun-sec-final', 'localappdata-e7', 'sumun', 'ca');
const ca = await loadOrCreateCA(dir);
const caFile = path.join(dir, 'ca-cert.pem');
const flows = [];
const p = await startProxy({ port: 0, tunnel: true, ca, onFlow: (f) => flows.push(f) });
const curl = (url) =>
  new Promise((resolve) =>
    execFile('curl', ['-s', '-o', os.devNull, '-w', '%{http_code}', '--max-time', '15', '-x', `http://127.0.0.1:${p.port}`, '--cacert', caFile, '--ssl-no-revoke', url], (e, out) => resolve(`${out}${e ? ` (curl 종료 ${e.code})` : ''}`)),
  );
for (const url of ['https://expired.badssl.com/', 'https://expired.badssl.com/', 'https://self-signed.badssl.com/', 'https://example.com/', 'https://expired.badssl.com/']) {
  const n = flows.length;
  const r = await curl(url);
  await new Promise((r) => setTimeout(r, 400));
  const got = flows.slice(n).map((f) => `${f.request.method} error=${JSON.stringify(f.error)} tls=${JSON.stringify(f.tls ? { ...f.tls, peer: f.tls.peer ? '(있음)' : undefined } : undefined)}`);
  console.log(`${url} → curl ${r}\n   ${got.join('\n   ')}`);
}
await p.close();
void fs;
