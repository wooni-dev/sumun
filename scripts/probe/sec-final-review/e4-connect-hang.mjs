// SEC 최종 검토 — 범위 밖 관찰 확인: 평문 요청의 목적지가 TCP 연결 단계에서 답이 없을 때(192.0.2.1, TEST-NET-1)
// upstreamTimeoutMs(여기서는 1500ms)가 연결 단계에도 적용되는지, 프록시가 언제 무엇으로 답하는지 잰다.
// 사용: node scripts/probe/sec-final-review/e4-connect-hang.mjs
import http from 'node:http';
import { startProxy } from '../../../src/proxy/server.ts';

const p = await startProxy({ port: 0, lookup: async () => [{ address: '192.0.2.1', family: 4 }], upstreamTimeoutMs: 1500 });
const t0 = performance.now();
const r = await new Promise((resolve) => {
  const q = http.request({ host: '127.0.0.1', port: p.port, path: 'http://hang.example/', headers: { host: 'hang.example' } }, (res) => (res.resume(), resolve(res.statusCode)));
  q.setTimeout(40_000, () => q.destroy(new Error('클라이언트 40초 제한')));
  q.on('error', (e) => resolve(`오류 ${e.message}`));
  q.end();
});
console.log(`평문 http://hang.example/ (→192.0.2.1, upstreamTimeoutMs 1500) → ${r}, ${Math.round(performance.now() - t0)}ms`);
await p.close();
