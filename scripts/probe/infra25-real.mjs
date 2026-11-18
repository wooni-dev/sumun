// [INFRA-25] 실측(E611): 사용자의 실제 채팅 뒤 사용자 결정 상태를 읽기만 한다(쓰지 않음).
// 실행: node scripts/probe/infra25-real.mjs  → 허용 파일(있음/없음·until·출처), 기록 파일의 마지막 3줄(kind·원문·시각)
import fs from 'node:fs';
import path from 'node:path';

const st = path.join(process.cwd(), '.claude', 'state');
let unlock = null;
try { unlock = JSON.parse(fs.readFileSync(path.join(st, 'tests-unlocked.json'), 'utf8')); } catch {}
let last = [];
try {
  last = fs.readFileSync(path.join(st, 'tests-unlock-log.jsonl'), 'utf8').split('\n').filter(Boolean).slice(-3)
    .map((l) => { const r = JSON.parse(l); return { kind: r.kind, prompt: r.prompt, at: new Date(r.at).toISOString(), prompt_id: r.prompt_id }; });
} catch {}
console.log(JSON.stringify({
  now: new Date().toISOString(),
  unlocked: unlock ? { untilIso: new Date(unlock.until).toISOString(), active: unlock.until > Date.now(), prompt: unlock.prompt ?? null, atIso: unlock.at ? new Date(unlock.at).toISOString() : null } : null,
  logLast: last,
}, null, 1));
