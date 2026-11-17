// [INFRA-23 검토] TIME_WAIT 세는 방법들의 시간·결과 비교(읽기만, 시스템 설정 안 바꿈)
// 실행: node scripts/probe/infra23-review/measure.mjs [만들 TIME_WAIT 수(기본 0)]
// 1) 인자 n>0이면 루프백 서버에 n번 연결·끊기(클라이언트가 먼저 닫음 → 클라이언트 쪽 동적 포트에 TIME_WAIT)
// 2) Get-NetTCPConnection(IPv4/IPv6 나눠), netstat -ano -p TCP / -p TCPv6 으로 세고 걸린 시간을 찍는다
import { spawnSync } from 'node:child_process';
import net from 'node:net';

const n = Number(process.argv[2] ?? 0);
async function churn(count, host) {
  const srv = net.createServer((s) => s.on('error', () => {}));
  await new Promise((r) => srv.listen(0, host, r));
  const port = srv.address().port;
  for (let i = 0; i < count; i++) {
    await new Promise((res) => {
      const c = net.connect(port, host, () => c.end());
      c.on('close', res);
      c.on('error', res);
    });
  }
  srv.close();
}
if (n > 0) {
  await churn(n, '127.0.0.1');
  await churn(Math.floor(n / 4), '::1');
}

function ps(cmd) {
  const t = Date.now();
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { ms: Date.now() - t, out: r.stdout.trim(), err: r.stderr.trim().slice(0, 300), status: r.status };
}
const tw = (filter) => ps(`@(Get-NetTCPConnection -State TimeWait -ErrorAction SilentlyContinue | Where-Object { ${filter} }).Count`);
console.log('GNTC 전체', tw('$true'));
console.log('GNTC 동적 IPv4', tw("$_.LocalPort -ge 49152 -and $_.LocalAddress -notmatch ':'"));
console.log('GNTC 동적 IPv6', tw("$_.LocalPort -ge 49152 -and $_.LocalAddress -match ':'"));
console.log('GNTC 상대가 동적(받은 쪽)', tw('$_.LocalPort -lt 49152 -and $_.RemotePort -ge 49152'));
console.log('GNTC 오류 시(잘못된 상태 이름)', ps('@(Get-NetTCPConnection -State TimeWaitX -ErrorAction SilentlyContinue).Count'));
console.log('GNTC 없는 상태(SilentlyContinue, 결과 0)', ps('@(Get-NetTCPConnection -State Bound -LocalPort 1 -ErrorAction SilentlyContinue).Count'));

for (const proto of ['TCP', 'TCPv6']) {
  const t = Date.now();
  const r = spawnSync('netstat', ['-ano', '-p', proto], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const lines = r.stdout.split(/\r?\n/);
  const twl = lines.filter((l) => /TIME_WAIT/.test(l));
  const dyn = twl.filter((l) => { const m = l.trim().split(/\s+/)[1]?.match(/:(\d+)$/); return m && Number(m[1]) >= 49152; });
  console.log(`netstat ${proto}`, { ms: Date.now() - t, timeWait: twl.length, dynLocal: dyn.length, sample: twl[0], header: lines.slice(0, 5).join(' / ') });
}
