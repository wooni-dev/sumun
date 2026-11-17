// [INFRA-23 검토] 이 PC에서 TIME_WAIT가 몇 초 남는지 잰다(클라이언트가 먼저 닫음, 루프백 IPv4).
// 실행: node scripts/probe/infra23-review/duration.mjs [n=300]
import { spawnSync } from 'node:child_process';
import net from 'node:net';

const n = Number(process.argv[2] ?? 300);
const srv = net.createServer((s) => s.on('error', () => {}));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const mine = new Set();
for (let i = 0; i < n; i++) {
  await new Promise((res) => {
    const c = net.connect(port, '127.0.0.1', () => { mine.add(c.localPort); c.end(); });
    c.on('close', res);
    c.on('error', res);
  });
}
srv.close();
const t0 = Date.now();
const count = () => spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).stdout.split(/\r?\n/)
  .filter((l) => l.includes('TIME_WAIT') && l.includes(`127.0.0.1:${port} `)).length;
for (;;) {
  const c = count();
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)}초: 내 TIME_WAIT ${c}`);
  if (c === 0 || Date.now() - t0 > 290000) break;
  await new Promise((r) => setTimeout(r, 10000));
}
