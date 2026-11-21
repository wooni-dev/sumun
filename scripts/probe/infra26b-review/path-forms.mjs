// [INFRA-26b 검토] 같은 파일을 가리키는 다른 경로 표기가 실제로 같은 파일에 쓰이는지(D: 드라이브, 이 폴더 아래 임시 폴더에서만).
// 실행: node scripts/probe/infra26b-review/path-forms.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const base = path.join(import.meta.dirname, 'tmp-pathforms');
fs.rmSync(base, { recursive: true, force: true });
const dir = path.join(base, '.claude', 'hooks');
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, 'guard.mjs');
const reset = () => fs.writeFileSync(target, 'ORIGINAL');
const forms = {
  trailingDot: path.join(dir, 'guard.mjs.'),
  trailingSpace: path.join(dir, 'guard.mjs '),
  adsData: path.join(dir, 'guard.mjs::$DATA'),
  upper: path.join(base, '.CLAUDE', 'HOOKS', 'GUARD.MJS'),
  dotdot: path.join(base, 'x', '..', '.claude', '.', 'hooks', 'guard.mjs'),
  extended: '\\\\?\\' + target,
};
for (const [k, p] of Object.entries(forms)) {
  reset();
  let r;
  try {
    fs.writeFileSync(p, 'CHANGED');
    r = fs.readFileSync(target, 'utf8') === 'CHANGED' ? 'same file written' : 'other file';
  } catch (e) {
    r = `error ${e.code}`;
  }
  console.log(`${k}\t${r}`);
}
// 8.3 짧은 이름
try {
  const out = execFileSync('cmd', ['/c', 'dir', '/x', '/a', base], { encoding: 'utf8' });
  const line = out.split(/\r?\n/).find((l) => /\.claude/i.test(l));
  console.log(`8.3 listing: ${line?.trim()}`);
  const m = line?.match(/\s([A-Z0-9_~]{1,8}~\d)\s+\.claude/i);
  if (m) {
    reset();
    fs.writeFileSync(path.join(base, m[1], 'hooks', 'guard.mjs'), 'CHANGED');
    console.log(`shortName ${m[1]}\t${fs.readFileSync(target, 'utf8') === 'CHANGED' ? 'same file written' : 'other'}`);
  } else console.log('shortName\tnone (8.3 off for this volume or no short name)');
} catch (e) {
  console.log(`8.3 error ${e.message}`);
}
// 정션: scripts 아래 정션이 .claude를 가리키면 정션 경로로 쓰기
try {
  const j = path.join(base, 'j');
  execFileSync('cmd', ['/c', 'mklink', '/J', j, path.join(base, '.claude')], { stdio: 'ignore' });
  reset();
  fs.writeFileSync(path.join(j, 'hooks', 'guard.mjs'), 'CHANGED');
  console.log(`junction\t${fs.readFileSync(target, 'utf8') === 'CHANGED' ? 'same file written' : 'other'}`);
  fs.rmdirSync(j);
} catch (e) {
  console.log(`junction error ${e.message}`);
}
fs.rmSync(base, { recursive: true, force: true });
