// [INFRA-23] 실측(E565·E566): 마지막 npm test 기록(last-run)의 full·실패·묶음 시간과 포트 기다림 자리를 출력한다(읽기만).
// 실행: node scripts/probe/infra23-real.mjs
import fs from 'node:fs';
import path from 'node:path';

const p = path.join(import.meta.dirname, '..', '..', '.claude', 'state', 'last-run.json');
const j = JSON.parse(fs.readFileSync(p, 'utf8'));
const w = j.portWaits ?? [];
const sum = Object.values(j.phaseMs ?? {}).reduce((a, b) => a + b, 0);
console.log(JSON.stringify({ at: j.at, full: j.full, exitCode: j.exitCode, total: j.total, failed: j.failed, phaseMs: j.phaseMs, 합계초: +(sum / 1000).toFixed(1), portLimit: j.portLimit, 자리: w.length }));
for (const x of w) if (x.waitedMs > 0 || x.failed || x.capped || x.label === 'parallel' || x.label === 'rust') console.log(JSON.stringify(x));
console.log(`capped ${w.filter((x) => x.capped).length}, failed ${w.filter((x) => x.failed).length}`);
