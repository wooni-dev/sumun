// [INFRA-22] 실측: UserPromptSubmit hook이 받는 입력과, 그 순간 대화 기록(transcript)에 같은 promptId의 user 항목이 있는지 기록한다.
// 쓰는 법(임시): .claude/settings.local.json의 UserPromptSubmit에 `node "$CLAUDE_PROJECT_DIR/scripts/probe/infra22-hook-input.mjs"`를 더한다.
// 결과: .claude/state/infra22-probe.jsonl(한 실행 한 줄). prompt 원문은 남기지 않고 앞 40자만 남긴다.
// 분석: node scripts/probe/infra22-hook-input.mjs --report
import fs from 'node:fs';
import path from 'node:path';

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const out = path.join(projectDir, '.claude', 'state', 'infra22-probe.jsonl');

if (process.argv.includes('--report')) {
  const rows = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  for (const r of rows) console.log(JSON.stringify(r));
  console.log(`줄 ${rows.length}`);
  process.exit(0);
}

const started = Date.now();
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const row = {
  at: new Date().toISOString(),
  keys: Object.keys(input).sort(),
  prompt_id: input.prompt_id ?? null,
  head: String(input.prompt ?? '').slice(0, 40),
};

// 그 순간 transcript에서 같은 promptId를 가진 user 항목(origin 있는 것)을 찾는다. 바로 없으면 잠깐 기다리며 다시 본다.
function look() {
  try {
    const lines = fs.readFileSync(input.transcript_path, 'utf8').split('\n').filter(Boolean);
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 400; i--) {
      let o;
      try { o = JSON.parse(lines[i]); } catch { continue; }
      if (o.type === 'user' && o.promptId === input.prompt_id && o.origin) {
        return { kind: o.origin.kind, promptSource: o.promptSource ?? null, fromEnd: lines.length - 1 - i };
      }
    }
  } catch (e) {
    return { error: String(e.code || e.message) };
  }
  return null;
}
let found = look();
row.foundAtStart = found;
const deadline = Date.now() + 3000;
while (!found && Date.now() < deadline) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  found = look();
}
row.found = found;
row.waitedMs = Date.now() - started;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.appendFileSync(out, JSON.stringify(row) + '\n');
