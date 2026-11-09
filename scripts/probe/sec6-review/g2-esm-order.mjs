// [SEC-6 검토] ESM 정적 import에서 "검사 모듈을 맨 앞에 import하면 다른 모듈보다 먼저 끝나는가"를 본다.
// 실행: node scripts/probe/sec6-review/g2-esm-order.mjs
// %TEMP%\sumun-sec6-review\g2-* 아래에서만 실행하고 지운다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const base = path.join(os.tmpdir(), 'sumun-sec6-review');
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, 'g2-'));
try {
  const w = (n, s) => fs.writeFileSync(path.join(root, n), s);
  w('package.json', '{"type":"module"}');
  // 검사 모듈: 비동기 검사(최상위 await) 뒤에 실패하면 종료
  w('check.ts', "console.log('check: 시작'); await new Promise((r) => setTimeout(r, 200)); console.log('check: 끝 → 거부'); process.exit(3);\n");
  w('lib.ts', "console.log('lib(=node-forge 자리): 실행됨 — 검사가 끝나기 전이면 우회');\n");
  w('entry-static.ts', "import './check.ts';\nimport './lib.ts';\nconsole.log('entry 본문');\n");
  w('entry-dynamic.ts', "await import('./check.ts');\nawait import('./lib.ts');\nconsole.log('entry 본문');\n");
  w('entry-body.ts', "import './lib.ts';\nconst { default: _ } = { default: 0 };\nconsole.log('entry 본문: 여기서 검사하면');\nawait import('./check.ts');\n");
  // 동기 검사(최상위 await 없음)를 맨 앞 정적 import로
  w('check-sync.ts', "import { execFileSync } from 'node:child_process';\nconsole.log('check-sync: 시작'); execFileSync('C:\\\\Windows\\\\System32\\\\whoami.exe'); console.log('check-sync: 끝 → 거부'); process.exit(3);\n");
  w('entry-static-sync.ts', "import './check-sync.ts';\nimport './lib.ts';\nconsole.log('entry 본문');\n");
  for (const e of ['entry-static.ts', 'entry-dynamic.ts', 'entry-body.ts', 'entry-static-sync.ts']) {
    let out = '';
    try {
      out = execFileSync(process.execPath, [path.join(root, e)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      out = String(err.stdout) + `(종료 코드 ${err.status})`;
    }
    console.log(`== ${e}\n${out.trim()}`);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  console.log('정리: 지움', root);
}
