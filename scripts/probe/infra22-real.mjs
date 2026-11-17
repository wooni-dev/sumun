// [INFRA-22] 실측(E554): 실제 알림·하위 에이전트 보고 전후로 사용자 결정 상태를 읽기만 한다.
// 실행: node scripts/probe/infra22-real.mjs  → 해제 파일(있음/없음·until), streak 키 수, 임시 실측 hook의 마지막 기록 머리
import fs from 'node:fs';
import path from 'node:path';

const st = path.join(process.cwd(), '.claude', 'state');
const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(st, f), 'utf8')); } catch { return null; }
};
const unlock = read('tests-unlocked.json');
const streak = read('test-streak.json');
let last = null;
try {
  const rows = fs.readFileSync(path.join(st, 'infra22-probe.jsonl'), 'utf8').split('\n').filter(Boolean);
  last = rows.slice(-3).map((l) => { const r = JSON.parse(l); return `${r.at} ${JSON.stringify(r.head)}`; });
} catch {}
console.log(JSON.stringify({
  now: new Date().toISOString(),
  unlocked: unlock ? { until: unlock.until, untilIso: new Date(unlock.until).toISOString() } : null,
  streakKeys: streak ? Object.keys(streak.counts ?? {}).length : null,
  probeLast: last,
}, null, 1));
