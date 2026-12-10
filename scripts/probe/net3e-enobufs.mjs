// [NET-3e] 진단(O87 — 허용 요청 근거): check-method의 show()처럼 maxBuffer 없이 `git show <ref>:docs/ai/progress.md`를 부르면
// progress.md가 1MiB(node 기본 maxBuffer 1,048,576바이트)를 넘은 커밋에서 ENOBUFS로 실패한다.
// 실행: node scripts/probe/net3e-enobufs.mjs   (읽기만)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
for (const ref of ['HEAD', 'main', '79d75a8']) {
  try {
    const s = execFileSync('git', ['show', `${ref}:docs/ai/progress.md`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    console.log(ref, 'ok', Buffer.byteLength(s));
  } catch (e) {
    console.log(ref, 'error', e.code);
  }
}
const big = execFileSync('git', ['show', 'HEAD:docs/ai/progress.md'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
console.log('HEAD with maxBuffer 64MiB ok', Buffer.byteLength(big));
