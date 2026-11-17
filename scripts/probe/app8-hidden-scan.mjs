// [APP-8] 조사: 저장소 소스에 실제로 들어 있는 숨은 문자(유니코드 범주 Cc·Cf·Zl·Zp, 탭·줄바꿈·CR 제외)를 파일마다 센다.
// 실행: node scripts/probe/app8-hidden-scan.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const KEEP = new Set([9, 10, 13]);
const globs = ['ui/**/*', 'test/**/*.ts', 'test/**/*.mjs', 'test/**/*.rs', 'src/**/*.rs', 'scripts/**/*.mjs', '.claude/hooks/**/*.mjs'];
let files = 0;
let total = 0;
for (const f of fs.globSync(globs, { cwd: root })) {
  const full = path.join(root, f);
  if (fs.statSync(full).isDirectory()) continue;
  files++;
  const hits = [...fs.readFileSync(full, 'utf8').matchAll(RE)].map((m) => m[0].codePointAt(0)).filter((cp) => !KEEP.has(cp));
  if (!hits.length) continue;
  total += hits.length;
  console.log(`${f.replaceAll('\\', '/')}\t${hits.length}\t${hits.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`).join(' ')}`);
}
console.log(`파일 ${files}개, 숨은 문자 합계 ${total}`);
