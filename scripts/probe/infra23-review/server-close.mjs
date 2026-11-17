// [INFRA-23 검토] 서버가 먼저 닫으면 TIME_WAIT가 서버 쪽(듣는 포트 하나)에 쌓인다.
// 듣는 포트가 listen(0)으로 받은 동적 포트면 "로컬 포트가 동적 범위인 TIME_WAIT 수"는 n이지만 실제로 차지한 포트는 1개.
// 실행: node scripts/probe/infra23-review/server-close.mjs [n=1000]
import { spawnSync } from 'node:child_process';
import net from 'node:net';

const n = Number(process.argv[2] ?? 1000);
const srv = net.createServer((s) => { s.on('error', () => {}); s.end(); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
for (let i = 0; i < n; i++) {
  await new Promise((res) => {
    const c = net.connect(port, '127.0.0.1');
    c.on('data', () => {});
    c.on('end', () => c.end());
    c.on('close', res);
    c.on('error', res);
  });
}
srv.close();
const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
  `$t = @(Get-NetTCPConnection -State TimeWait -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -ge 49152 }); "entries=$($t.Count) distinctLocalPorts=$(@($t | Select-Object -ExpandProperty LocalPort -Unique).Count) onServerPort=$(@($t | Where-Object { $_.LocalPort -eq ${port} }).Count)"`], { encoding: 'utf8' });
console.log(`서버 포트 ${port}`, r.stdout.trim());
