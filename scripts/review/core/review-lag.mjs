// [CORE 검토] review-flow 5.4에서 창 줄이 늦게 나타난 현상 재현: 요청을 보낸 뒤 창 줄 수가 언제 따라오는지 시간과 함께 잰다.
// 실행: node scripts/review/core/review-lag.mjs
import { build, launchApp, freePort, sleep, waitFor, check, results, raw, curl, server, ok } from './lib.mjs';

const exe = build();
const P = await freePort();
const D = await freePort();
const dest = await server(D, (first) => ok(`dest ${first}`));
const app = await launchApp(exe, P);
const t0 = Date.now();
const log = [];
const count = async () => app.script('return document.querySelectorAll("[data-flow]").length;');
async function step(label, fn) {
  const s = Date.now();
  const r = await fn();
  log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${label} (${Date.now() - s}ms) → ${typeof r === 'string' ? r : JSON.stringify(r)} | 창 ${await count()}줄`);
}
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 15000, '켜짐');
  await step('curl 평문', async () => (await curl(['-x', `http://127.0.0.1:${P}`, `http://127.0.0.1:${D}/a`])).code);
  for (const u of ['2130706433', '127.1', '0.0.0.0']) await step(`raw ${u}`, async () => (await raw(P, `GET http://${u}:${D}/n HTTP/1.1\r\nHost: x\r\n\r\n`)).first);
  await step('raw localhost.evil.com', async () => (await raw(P, `GET http://localhost.evil.com:${D}/n HTTP/1.1\r\nHost: x\r\n\r\n`)).first);
  await step('raw [::ffff:127.0.0.1]', async () => (await raw(P, `GET http://[::ffff:127.0.0.1]:${D}/v6m HTTP/1.1\r\nHost: x\r\n\r\n`)).first);
  await step('raw loop 127.0.0.1:P', async () => (await raw(P, `GET http://127.0.0.1:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`)).first);
  await step('raw loop lvh.me:P', async () => (await raw(P, `GET http://lvh.me:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`)).first);
  await step('curl 평문 2', async () => (await curl(['-x', `http://127.0.0.1:${P}`, `http://127.0.0.1:${D}/b`])).code);
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s 대기 | 창 ${await count()}줄 | 상태 ${await app.state()}`);
    if ((await count()) >= 9) break;
  }
  check('L1 창 줄 수 시간표', null, log);
} finally {
  await app.close();
  await dest.close();
}
console.log(`합계: INFO ${results.length}`);
process.exit(0);
