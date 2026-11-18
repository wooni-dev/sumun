// [WID-2b 검토] 이름 있는 파이프의 선점·가짜 서버·원격 경로(SMB) 도달 실험.
// node(libuv) 파이프 서버를 "먼저 잡은 프로그램"으로 쓴다. 네트워크 포트를 새로 열지 않는다(\\127.0.0.1·\\localhost 경로는 이 PC의 SMB 서비스로 간다).
// 실행: node scripts/probe/wid2b-review/pipe.mjs
import net from 'node:net';
import { spawnSync } from 'node:child_process';

const name = `sumun-wid2b-review-${process.pid}-${Date.now()}`;
const local = `\\\\.\\pipe\\${name}`;
const got = [];

const listen = (p) => new Promise((res) => {
  const s = net.createServer((k) => {
    k.on('data', (d) => got.push(`${p === local ? 'A' : 'B'}<-${d.toString('utf8').slice(0, 40)}`));
    k.on('error', () => {});
  });
  s.once('error', (e) => res({ s: null, err: e.code }));
  s.listen(p, () => res({ s, err: null }));
});

const send = (p, msg, ms = 3000) => new Promise((res) => {
  const k = net.connect(p);
  const t = setTimeout(() => { k.destroy(); res('timeout'); }, ms);
  k.on('connect', () => { k.end(msg); clearTimeout(t); setTimeout(() => res('sent'), 200); });
  k.on('error', (e) => { clearTimeout(t); res(e.code); });
});

const a = await listen(local);
console.log('1 squatter A listen', local, a.err ?? 'ok');
const b = await listen(local);
console.log('2 second server B same name', b.err ?? 'ok');
console.log('3 client -> \\\\.\\pipe', await send(local, 'show-main from second'));
for (const host of ['127.0.0.1', 'localhost']) {
  console.log(`4 client -> \\\\${host}\\pipe`, await send(`\\\\${host}\\pipe\\${name}`, `via ${host}`));
}
// 파이프 DACL(PowerShell Get-Acl) — 기본 보안 설명자에서 누가 열 수 있는가
const acl = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Acl '${local}').Access | ForEach-Object { "$($_.IdentityReference) $($_.FileSystemRights) $($_.AccessControlType)" }`], { encoding: 'utf8' });
console.log('5 pipe ACL:', (acl.stdout.trim() || acl.stderr.trim().split('\n')[0]).split(/\r?\n/).join(' | '));
await new Promise((r) => setTimeout(r, 300));
console.log('6 received by A:', JSON.stringify(got));
a.s?.close();
b.s?.close();
