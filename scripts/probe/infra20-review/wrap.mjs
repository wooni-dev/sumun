// [INFRA-20 검토] 감싸는 진입 파일 두 방식이 깨짐을 잡는지 잰다(해결안 확정 아님, 사례 판정용).
//  A: 같은 프로세스에서 await import(guard) — try/catch
//  B: 자식 프로세스로 guard 실행 + 시간 제한 + 종료 코드 확인
// 실행: node scripts/probe/infra20-review/wrap.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra20-wrap-'));
const bodies = {
  syntax: 'const = ;',
  throwTop: 'throw new Error("boom");',
  exit0: 'process.exit(0);',
  loop: 'while(true){}',
  asyncThrow: 'setTimeout(() => { throw new Error("later"); }, 10);',
  unhandledRejection: 'Promise.reject(new Error("rej"));',
};
const wrapA = `
try { await import(process.argv[2]); console.log('A:import 끝(판정 없음)'); }
catch (e) { console.log('A:잡음 ' + e.name); }
`;
fs.writeFileSync(path.join(dir, 'wrapA.mjs'), wrapA);
for (const [name, body] of Object.entries(bodies)) {
  const f = path.join(dir, `${name}.mjs`);
  fs.writeFileSync(f, body);
  const a = spawnSync('node', [path.join(dir, 'wrapA.mjs'), pathToFileURL(f).href], { encoding: 'utf8', timeout: 5000 });
  const t0 = Date.now();
  const b = spawnSync('node', [f], { encoding: 'utf8', timeout: 3000 });
  console.log(`${name}: A status=${a.status} signal=${a.signal} out=${JSON.stringify(a.stdout.trim())} | B status=${b.status} signal=${b.signal} error=${b.error?.code ?? ''} ms=${Date.now() - t0}`);
}
fs.rmSync(dir, { recursive: true, force: true });
