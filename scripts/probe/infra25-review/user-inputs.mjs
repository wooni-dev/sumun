// [INFRA-25 검토] 지난 세션 transcript에서 "테스트 수정 허용"·"테스트 잠금"이 들어 있는 user 항목 원문을 모은다(읽기만).
// 사용: node scripts/probe/infra25-review/user-inputs.mjs [transcript 폴더]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = process.argv[2] || path.join(os.homedir(), '.claude', 'projects', 'D--secretary-sumun');
const RE = /테스트\s*(수정\s*허용|잠금)/;
const seen = new Map();
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
  for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== 'user') continue;
    const c = e.message?.content;
    const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text) : [];
    for (const t of texts) {
      if (!RE.test(t)) continue;
      const kind = /^\s*<(task-notification|agent-message)/i.test(t) ? 'auto' : /^\s*</.test(t) ? 'tag?' : 'plain';
      const key = kind + '|' + (t.length > 160 ? t.slice(0, 160) + `…(${t.length}자)` : t);
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
}
for (const [k, n] of [...seen].sort((a, b) => b[1] - a[1])) console.log(n, JSON.stringify(k));
