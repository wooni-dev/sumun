// [INFRA-26b 검토] 하드 링크: 보호 파일에 하드 링크를 다른 이름으로 만들면, 그 이름으로 쓴 내용이 보호 파일에 반영되고
// realpath로는 원래 파일을 알아낼 수 없는가(D:, 이 폴더 아래 임시 폴더에서만). 실행: node scripts/probe/infra26b-review/hardlink.mjs
import fs from 'node:fs';
import path from 'node:path';

const base = path.join(import.meta.dirname, 'tmp-hardlink');
fs.rmSync(base, { recursive: true, force: true });
fs.mkdirSync(path.join(base, '.claude', 'hooks'), { recursive: true });
fs.mkdirSync(path.join(base, 'scripts', 'probe'), { recursive: true });
const target = path.join(base, '.claude', 'hooks', 'guard-core.mjs');
const link = path.join(base, 'scripts', 'probe', 'g.mjs');
fs.writeFileSync(target, 'ORIGINAL');
fs.linkSync(target, link);
fs.writeFileSync(link, 'CHANGED'); // 제자리 쓰기
console.log(`in-place write via hardlink -> target: ${fs.readFileSync(target, 'utf8')}`);
console.log(`realpath(link) = ${path.relative(base, fs.realpathSync(link))} (target is .claude/hooks/guard-core.mjs)`);
console.log(`nlink(target) = ${fs.statSync(target).nlink}`);
// 임시 파일에 쓰고 이름 바꾸기(편집기 방식)면 링크가 끊긴다
fs.writeFileSync(link + '.tmp', 'RENAMED');
fs.renameSync(link + '.tmp', link);
console.log(`write-temp+rename via link -> target: ${fs.readFileSync(target, 'utf8')}`);
fs.rmSync(base, { recursive: true, force: true });
