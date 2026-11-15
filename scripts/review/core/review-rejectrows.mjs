// [CORE 검토] 거절된 요청이 창 줄에 어떻게 보이는지 원문으로 확인한다(Q11 거절도 기록).
// 실행: node scripts/review/core/review-rejectrows.mjs
import { build, launchApp, freePort, sleep, waitFor, check, results, raw, listening } from './lib.mjs';

const exe = build();
const P = await freePort();
const app = await launchApp(exe, P);
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
  // 리스너 줄: 로컬 주소 칸(2번째)만 본다
  const ls = listening(P).map((l) => l.split(/\s+/)[1]);
  check('1.2 리스너 로컬 주소는 127.0.0.1·[::1]만', ls.length === 2 && ls.includes(`127.0.0.1:${P}`) && ls.includes(`[::1]:${P}`), ls);
  for (const req of [
    `GET http://127.0.0.1:1/a HTTP/1.1\nHost: x\n\n`,
    `GET / HTTP/1.1\r\nHost: x\r\n\r\n`,
    `GET http://127.0.0.1:1/a HTTP/1.1\r\nX: ${'a'.repeat(70 * 1024)}\r\n\r\n`,
    `GARBAGE\r\n\r\n`,
    `CONNECT bad target HTTP/1.1\r\n\r\n`,
    `GET http://127.1:1/ HTTP/1.1\r\n\r\n`,
  ]) await raw(P, req);
  await sleep(1200);
  const rows = await app.rows();
  check('거절 줄 원문', null, rows.map((t) => JSON.stringify(t)));
  check('거절 6건이 모두 줄로 남음', rows.length === 6, rows.length);
} finally {
  await app.close();
}
console.log(`합계: PASS ${results.filter((r) => r.pass === true).length}, FAIL ${results.filter((r) => r.pass === false).length}`);
