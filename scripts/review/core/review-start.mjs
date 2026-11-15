// [CORE 검토] 시작 조건: 잘못된 포트 인자, 127.0.0.1을 남이 먼저 잡은 경우, 허용 이름 목록(settings.json).
// (허용 목록 실행 확인은 권한 거절로 뺐다)
// 실행: node scripts/review/core/review-start.mjs
import net from 'node:net';



import { build, launchApp, freePort, waitFor, check, results, curl, connectResult, server, ok } from './lib.mjs';

const exe = build();
const state = async (app) => waitFor(async () => { const s = await app.state(); return s && s !== '확인 중' ? s : null; }, 15000, '상태').catch(() => null);

for (const arg of ['abc', '0', '070000', '+3000', '65536', '3000 ']) {
  const app = await launchApp(exe, arg);
  try { check(`S1 --port=${JSON.stringify(arg)}`, (await state(app))?.startsWith('꺼짐(포트 값이 잘못됨)'), await app.state()); } finally { await app.close(); }
}

// 남이 127.0.0.1:Q를 먼저 잡음 → 꺼짐, [::1]:Q도 열지 않음
{
  const q = await freePort();
  const other = net.createServer();
  await new Promise((r) => other.listen({ host: '127.0.0.1', port: q, exclusive: true }, r));
  const app = await launchApp(exe, q);
  try {
    const s = await state(app);
    check('S2 127.0.0.1:Q 선점 → 꺼짐·[::1]:Q 닫힘', s?.includes('꺼짐') && (await connectResult('::1', q)) !== 'connected', { s, v6: await connectResult('::1', q) });
  } finally { await app.close(); other.close(); }
}

// 0.0.0.0 선점 경우(G3)는 검토 지침상 0.0.0.0에 포트를 열 수 없어 뺐다. 허용 이름 목록(LOCALAPPDATA를 바꿔 켜는 부분)은 검토 환경에서 실행 권한이 거절되어 뺐다 — 코드 읽기로만 판정
console.log(`\n합계: PASS ${results.filter((r) => r.pass === true).length}, FAIL ${results.filter((r) => r.pass === false).length}`);
process.exit(0);
