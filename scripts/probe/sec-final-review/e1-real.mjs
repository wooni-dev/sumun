// SEC 최종 검토(독립 검토자) 실측 1: 실제 진입점 node src/index.ts를 임시 LOCALAPPDATA로 띄워서
//  A. netstat로 바인딩 주소(127.0.0.1·[::1]만, 0.0.0.0·[::]·LAN 없음)
//  B. 시작 출력에 레지스트리 ProxyServer/AutoConfigURL 원문이 없는지(값이 있을 때만 의미 있음 — 읽기만)
//  C. curl(실제 클라이언트)로 평문 HTTP·HTTPS 복호화(--cacert 임시 CA) → 대시보드 API 상세의 tls.peer
//  D. 공개 DNS에서 루프백으로 풀리는 실제 이름(localtest.me 등)으로 평문·CONNECT → 403 기대
//  E. 목록 API에 peer·sha256이 없는지
// 사용: node scripts/probe/sec-final-review/e1-real.mjs
// 레지스트리·인증서 저장소·시스템 프록시는 바꾸지 않는다(reg query만).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import dns from 'node:dns';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TMP = path.join(os.tmpdir(), 'sumun-sec-final');
const LAD = path.join(TMP, 'localappdata');
fs.mkdirSync(LAD, { recursive: true });
const PORT = Number(process.argv[2] ?? 47180);
const out = [];
const say = (s) => (console.log(s), out.push(s));

const child = spawn(process.execPath, ['src/index.ts', '--port', String(PORT), '--decrypt'], { cwd: ROOT, env: { ...process.env, LOCALAPPDATA: LAD } });
let stdout = '';
let stderr = '';
child.stdout.on('data', (d) => (stdout += d));
child.stderr.on('data', (d) => (stderr += d));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && !/대시보드: http/.test(stdout); i++) await wait(100);
await wait(3500); // 켤 때 안내(최대 3초)
const m = stdout.match(/대시보드: (http:\/\/127\.0\.0\.1:(\d+)\/#t=([A-Za-z0-9_-]+))/);
if (!m) {
  say(`시작 실패: ${stdout} ${stderr}`);
  child.kill();
  process.exit(1);
}
const DPORT = Number(m[2]);
const TOKEN = m[3];
say(`[시작 출력]\n${stdout.trim()}`);

// A. 바인딩
const ns = execFileSync('C:\\Windows\\System32\\netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'latin1' }) + execFileSync('C:\\Windows\\System32\\netstat.exe', ['-ano', '-p', 'TCPv6'], { encoding: 'latin1' });
const listen = ns.split(/\r?\n/).filter((l) => /LISTENING/.test(l) && l.trim().endsWith(` ${child.pid}`)).map((l) => l.trim().split(/\s+/)[1]);
say(`[A] PID ${child.pid} LISTENING: ${listen.join(', ')}`);
const bad = listen.filter((a) => !/^(127\.0\.0\.1|\[::1\]):\d+$/.test(a));
say(`[A] 루프백 밖 바인딩: ${bad.length ? bad.join(', ') : '없음'}; 프록시 ${PORT}·대시보드 ${DPORT} 각각 두 주소: ${[PORT, DPORT].every((p) => listen.includes(`127.0.0.1:${p}`) && listen.includes(`[::1]:${p}`))}`);

// B. 레지스트리 원문
let regRaw = [];
try {
  const r = execFileSync('C:\\Windows\\System32\\reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { encoding: 'latin1' });
  for (const name of ['ProxyServer', 'AutoConfigURL', 'ProxyOverride']) {
    const v = r.match(new RegExp(`^\\s+${name}\\s+REG_SZ\\s+(.*)$`, 'mi'));
    if (v && v[1].trim()) regRaw.push([name, v[1].trim()]);
  }
} catch {}
say(`[B] 레지스트리 값 개수(ProxyServer·AutoConfigURL·ProxyOverride 중 비어 있지 않은 것): ${regRaw.length}`);
for (const [n, v] of regRaw) say(`[B] ${n} 원문이 시작 출력에 ${stdout.includes(v) ? '있음(문제)' : '없음'} (길이 ${v.length})`);

// C. curl
const CA = path.join(LAD, 'sumun', 'ca', 'ca-cert.pem');
const curl = (args) => {
  try {
    return execFileSync('curl', ['-s', '-o', os.devNull, '-w', '%{http_code}', '--max-time', '15', '-x', `http://127.0.0.1:${PORT}`, ...args], { encoding: 'utf8' });
  } catch (e) {
    return `curl 오류 ${e.status} ${String(e.stdout)}`;
  }
};
say(`[C] curl 평문 http://example.com/ → ${curl(['http://example.com/'])}`);
say(`[C] curl HTTPS https://example.com/ (--cacert 임시 CA) → ${curl(['--cacert', CA, '--ssl-no-revoke', 'https://example.com/'])}`);
say(`[C] curl HTTPS https://www.google.com/ → ${curl(['--cacert', CA, '--ssl-no-revoke', 'https://www.google.com/'])}`);
say(`[C] curl HTTPS https://expired.badssl.com/ (목적지 인증서 만료 → 502, 인증서 표시 없음 기대) → ${curl(['--cacert', CA, '--ssl-no-revoke', 'https://expired.badssl.com/'])}`);

// D. 실제 공개 이름이 루프백으로 풀리는 것
for (const name of ['localtest.me', '127.0.0.1.nip.io']) {
  let addrs = '해석 실패';
  try {
    addrs = (await dns.promises.lookup(name, { all: true })).map((a) => a.address).join(',');
  } catch {}
  say(`[D] ${name} DNS → ${addrs}`);
  say(`[D] curl 평문 http://${name}:${DPORT}/ (대시보드 포트) → ${curl([`http://${name}:${DPORT}/`])}`);
  say(`[D] curl 평문 http://${name}:47999/ (빈 포트) → ${curl([`http://${name}:47999/`])}`);
  say(`[D] curl CONNECT https://${name}:47999/ → ${curl(['--cacert', CA, '--ssl-no-revoke', `https://${name}:47999/`])}`);
}
say(`[D] curl 평문 http://localhost:47999/ (예외 이름, 빈 포트 → 502 기대) → ${curl(['http://localhost:47999/'])}`);

// E. API
const api = (p) =>
  new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: DPORT, path: p, headers: { authorization: `Bearer ${TOKEN}`, 'sec-fetch-site': 'same-origin' } }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    }).on('error', (e) => resolve({ status: 0, body: String(e) }));
  });
const list = await api('/api/flows');
say(`[E] 목록 /api/flows → ${list.status}, 길이 ${list.body.length}, 'peer' 포함: ${list.body.includes('peer')}, 'sha256' 포함: ${list.body.includes('sha256')}`);
let items = [];
try {
  const j = JSON.parse(list.body);
  items = j.items ?? j.flows ?? j;
} catch {
  say(`[E] 목록 본문 앞부분: ${list.body.slice(0, 300)}`);
}
for (const it of Array.isArray(items) ? items : []) {
  const d = await api(`/api/flows/${it.id}`);
  let j = {};
  try {
    j = JSON.parse(d.body);
  } catch {}
  const t = j.request?.target;
  say(`[E] #${it.id} ${j.request?.method} ${t ? `${t.scheme ?? ''}://${t.host}:${t.port}` : '-'} 상태 ${j.response?.status ?? '-'} 오류 ${j.error ? j.error.code + ' ' + (j.error.status ?? '') : '-'} tls.peer: ${j.tls?.peer ? `주체 ${JSON.stringify(j.tls.peer.subject)} 발급자 ${JSON.stringify(j.tls.peer.issuer.split('\n').slice(-1)[0])} SAN ${JSON.stringify(j.tls.peer.san.slice(0, 60))} sha256 ${j.tls.peer.sha256.slice(0, 23)}… 기간 ${new Date(j.tls.peer.validFrom).toISOString()}~${new Date(j.tls.peer.validTo).toISOString()}` : j.tls ? `없음(tls 있음: ${JSON.stringify(j.tls)})` : '해당 없음'}`);
}

child.kill('SIGINT');
await wait(2500);
say(`[끝] 남은 출력:\n${stdout.split('\n').slice(-6).join('\n')}`);
fs.writeFileSync(path.join(TMP, 'e1-result.txt'), out.join('\n'));
