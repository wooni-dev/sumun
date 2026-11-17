// [APP 검토] 긴(하지만 올바른) xn-- 꼬리표 하나를 그릴 때 hostNote(ui/text.js)가 드는 시간.
// 코어 parse_host는 꼬리표 길이(63자)를 보지 않고, 요청 머리는 64KiB까지 받는다(src/core/http1.rs MAX_REQ_HEAD).
// 실행: node scripts/review/app/puny-cost.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ctx = vm.createContext({ URL });
vm.runInContext(readFileSync(path.join(ROOT, 'ui', 'text.js'), 'utf8'), ctx);
for (const n of [1000, 3000, 5000, 8000]) {
  let ascii;
  try { ascii = new URL(`http://${"가나".repeat(n / 2)}.com/`).hostname; } catch { console.log(`한글 ${n}자: URL API가 거절`); continue; }

  const t = performance.now();
  const note = ctx.hostNote(`http://${ascii}/`);
  console.log(`한글 ${n}자 → xn-- 꼬리표 ${ascii.length}자: hostNote ${(performance.now() - t).toFixed(1)}ms, 꼬리표 붙음 ${note.length > 0}`);
}
