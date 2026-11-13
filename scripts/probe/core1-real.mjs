// [CORE-1] E468(O31) 실제 클라이언트 실측.
//  A) 이번 빌드 sumun.exe를 WebDriver 없이 --port=P로 직접 켜고, 실제 curl.exe로 -x 127.0.0.1:P·-x localhost:P 평문 POST →
//     응답 코드, 목적지가 받은 Via, 앱 프로세스 트리가 LISTEN하는 주소(127.0.0.1:P·::1:P 둘뿐이어야 함)
//  B) WebDriver로 켜서 같은 요청 두 개 → 창 [data-proxy-state]와 [data-flow] 줄
// 실행: node scripts/probe/core1-real.mjs   (127.0.0.1·::1만 쓴다. 시스템 프록시는 바꾸지 않는다)
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { build, launchApp, freePort, waitFor, sleep, curl } from '../../test/core/_app.mjs';

const exe = build();
const seen = [];
const dest = http.createServer((req, res) => { seen.push(`${req.method} ${req.url} via=${req.headers.via}`); req.resume(); req.on('end', () => res.end('dest-ok')); });
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
const D = dest.address().port;
const post = (proxy, tag) => curl(['-x', proxy, '-H', 'Cookie: sid=real', '--data-binary', 'hello-sumun', `http://127.0.0.1:${D}/submit?x=${tag}`]);

// A) 직접 실행
const P = await freePort();
const app = spawn(exe, [`--port=${P}`], { stdio: 'ignore' });
await sleep(4000);
const a1 = await post(`http://127.0.0.1:${P}`, 'v4');
const a2 = await post(`http://localhost:${P}`, 'localhost');
const ps = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; $ids = @(${app.pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId)) | Select-Object -Unique } while ($ids.Count -ne $n); Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)" }`;
const listen = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/).filter(Boolean).sort();
spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
console.log(`A 직접 실행 --port=${P}: -x 127.0.0.1 → ${a1.code} ${a1.body}, -x localhost → ${a2.code} ${a2.body}`);
console.log(`A 목적지가 받은 것: ${JSON.stringify(seen)}`);
console.log(`A 앱 프로세스 트리 LISTEN: ${JSON.stringify(listen)}`);

// B) WebDriver로 창 확인
const Q = await freePort();
const w = await launchApp(exe, String(Q));
try {
  await waitFor(async () => (await w.state())?.includes('켜짐'), 10000, '켜짐');
  const b1 = await post(`http://127.0.0.1:${Q}`, 'window-v4');
  const b2 = await post(`http://localhost:${Q}`, 'window-localhost');
  await waitFor(async () => (await w.rows()).length >= 2, 5000, '줄 2개');
  console.log(`B 창(--port=${Q}): curl ${b1.code}·${b2.code}, 상태 ${JSON.stringify(await w.state())}, 줄 ${JSON.stringify(await w.rows())}`);
} finally {
  await w.close();
  dest.close();
}
