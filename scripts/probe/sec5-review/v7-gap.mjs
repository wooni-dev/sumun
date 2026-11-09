// [SEC-5 검토] 127.0.0.1:0 listen 콜백 → ::1:P listen 콜백까지 걸리는 시간(창의 크기), 그리고
// 남이 netstat(Get-NetTCPConnection)로 새 리스너를 알아내는 데 걸리는 시간. 같은 사용자.
// 실행: node scripts/probe/sec5-review/v7-gap.mjs
import net from 'node:net';
import { execFileSync } from 'node:child_process';
const gaps = [];
for (let i = 0; i < 50; i++) {
  const a = net.createServer();
  await new Promise((r) => a.listen(0, '127.0.0.1', r));
  const t = process.hrtime.bigint();
  const b = net.createServer();
  await new Promise((r) => b.listen(a.address().port, '::1', r));
  gaps.push(Number(process.hrtime.bigint() - t) / 1e6);
  a.close(); b.close();
}
gaps.sort((x, y) => x - y);
console.log('127 listen 뒤 ::1 listen까지(ms) 중앙', gaps[25].toFixed(3), '최대', gaps.at(-1).toFixed(3));
const t0 = Date.now();
execFileSync('netstat', ['-ano', '-p', 'TCP']);
console.log('netstat 한 번(ms)', Date.now() - t0);
