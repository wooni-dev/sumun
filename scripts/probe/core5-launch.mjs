// [CORE-5] 실측: 실제 앱(WebDriver)을 여러 개 동시에 켤 때 켜기가 실패하는지, 실패하면 어떤 오류인지 본다.
// 배경: 전체 npm test에서 실제 앱 테스트 파일이 끝나지 않고 남았다. 남은 프로세스에는 타이머·자식이 없고 목적지 서버만 열려 있었다
//   (test/core/core4b-app.test.ts는 launchWith를 try 밖에서 부른다 → 켜기 실패면 finally가 돌지 않아 서버가 남는다고 추측).
// 사용: node scripts/probe/core5-launch.mjs [동시 개수=6] [CPU 부하 프로세스 수=0]
import { spawn } from 'node:child_process';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const N = Number(process.argv[2] ?? 6);
const LOAD = Number(process.argv[3] ?? 0);
const exe = build();
// 부하: 바쁜 루프를 도는 node 프로세스(전체 테스트의 Rust·infra 테스트 대신)
const burners = Array.from({ length: LOAD }, () => spawn(process.execPath, ['-e', 'const end = Date.now() + 120000; while (Date.now() < end) {}'], { stdio: 'ignore' }));
const t0 = Date.now();
const res = await Promise.allSettled(Array.from({ length: N }, async (_, i) => {
  const port = await freePort();
  const t = Date.now();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, `앱 ${i} 켜짐`);
    return `앱 ${i}: 켜짐 ${Date.now() - t}ms`;
  } finally {
    await app.close();
  }
}));
for (const b of burners) b.kill();
let fail = 0;
for (const [i, r] of res.entries()) {
  if (r.status === 'fulfilled') console.log(r.value);
  else { fail++; console.log(`앱 ${i}: 실패 — ${String(r.reason?.message ?? r.reason).slice(0, 300)}`); }
}
console.log(`동시 ${N}개, 부하 ${LOAD}개: 실패 ${fail}개, 전체 ${Date.now() - t0}ms`);
