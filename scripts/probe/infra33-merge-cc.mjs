// [INFRA-33] 실측: `git diff-tree --cc --no-commit-id --name-only <병합>`이 악성 병합(병합 커밋 안에서만 바뀐 test/)만 내고,
// 보통 병합(한쪽 부모 그대로)과 양쪽이 다른 파일을 바꾼 병합에서는 test/를 내지 않는지 본다.
//   node scripts/probe/infra33-merge-cc.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra33-cc-'));
const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
const put = (f, s) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), s);
};
const cc = (m) => git('diff-tree', '--cc', '--no-commit-id', '--name-only', m, '--', 'test/').split('\n').filter(Boolean);
try {
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'probe@example.invalid');
  git('config', 'user.name', 'probe');
  put('test/a.test.ts', 'a1\n');
  put('src/x.ts', 'x1\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');

  // ① 보통 병합: 브랜치가 test/를 고치고 main은 src/를 고침
  git('checkout', '-q', '-b', 'f1');
  put('test/a.test.ts', 'a2\n');
  git('commit', '-qam', 'f1 test');
  git('checkout', '-q', 'main');
  put('src/x.ts', 'x2\n');
  git('commit', '-qam', 'main src');
  git('merge', '-q', '--no-ff', '-m', 'merge f1', 'f1');
  const normal = cc('HEAD');

  // ② 악성 병합: 병합 커밋 안에서 test/를 더 고침(양쪽 부모 어디에도 없는 내용)
  git('checkout', '-q', '-b', 'f2');
  put('src/y.ts', 'y\n');
  git('add', '-A');
  git('commit', '-qm', 'f2 src');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '--no-commit', 'f2');
  put('test/a.test.ts', 'evil\n');
  git('add', '-A');
  git('commit', '-qm', 'merge f2 (evil)');
  const evil = cc('HEAD');

  // ③ 악성 병합(새 파일): 병합 커밋 안에서 test/ 새 파일을 더함
  git('checkout', '-q', '-b', 'f3');
  put('src/z.ts', 'z\n');
  git('add', '-A');
  git('commit', '-qm', 'f3 src');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '--no-commit', 'f3');
  put('test/new.test.ts', 'n\n');
  git('add', '-A');
  git('commit', '-qm', 'merge f3 (evil add)');
  const evilAdd = cc('HEAD');

  console.log(JSON.stringify({ normal, evil, evilAdd }));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
