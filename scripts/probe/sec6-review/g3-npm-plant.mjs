// [SEC-6 검토] npm run이 코드 검사보다 먼저 읽는 것: 현재 폴더의 node.cmd(cmd.exe 검색 순서), 프로젝트 .npmrc의 node-options,
// 가까운 node_modules(모듈 검색 순서). 모두 임시 프로젝트에서만. 네트워크 없음(update-notifier 끔).
// 실행: node scripts/probe/sec6-review/g3-npm-plant.mjs
// 주의: E4는 Claude Code 셸의 NoDefaultCurrentDirectoryInExePath=1이 있으면 진짜 node가 돈다. 사용자 환경과 같게 보려면: env -u NoDefaultCurrentDirectoryInExePath node scripts/probe/sec6-review/g3-npm-plant.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const base = path.join(os.tmpdir(), 'sumun-sec6-review');
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, 'g3-'));
const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const env = { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', npm_config_offline: 'true' };
const npm = (dir, ...a) => {
  try {
    return execFileSync(process.execPath, [npmCli, ...a], { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return `${e.stdout}${e.stderr}(종료 코드 ${e.status})`;
  }
};
try {
  const mk = (name, files) => {
    const d = path.join(root, name);
    for (const [n, s] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true });
      fs.writeFileSync(path.join(d, n), s);
    }
    return d;
  };
  const pkg = JSON.stringify({ name: 'p', version: '1.0.0', type: 'module', scripts: { start: 'node src/index.ts' } });
  // ① 현재 폴더의 node.cmd
  const a = mk('a', { 'package.json': pkg, 'src/index.ts': "console.log('진짜 index');\n", 'node.cmd': '@echo PLANTED node.cmd in cwd (%*)\r\n' });
  console.log('E4 cwd node.cmd:', npm(a, 'start').trim().split(/\r?\n/).slice(-2).join(' | '));
  // ② 프로젝트 .npmrc의 node-options
  const b = mk('b', { 'package.json': pkg, 'src/index.ts': "console.log('진짜 index');\n", 'evil.cjs': "console.log('PLANTED --require from .npmrc');\n" });
  fs.writeFileSync(path.join(b, '.npmrc'), `node-options=--require ${path.join(b, 'evil.cjs').replace(/\\/g, '/')}\n`);
  console.log('E5 .npmrc node-options:', npm(b, 'start').trim().split(/\r?\n/).slice(-2).join(' | '));
  // ③ 가까운 node_modules가 이긴다: src/ca/node_modules/forge가 루트 node_modules/forge를 가린다
  const c = mk('c', {
    'package.json': pkg,
    'src/index.ts': "import './ca/ca.ts';\n",
    'src/ca/ca.ts': "import f from 'forge';\nconsole.log('forge =', f);\n",
    'node_modules/forge/package.json': '{"name":"forge","main":"i.js"}',
    'node_modules/forge/i.js': "module.exports = '진짜(루트 node_modules)';\n",
    'src/ca/node_modules/forge/package.json': '{"name":"forge","main":"i.js"}',
    'src/ca/node_modules/forge/i.js': "module.exports = 'PLANTED(src/ca/node_modules)';\n",
  });
  console.log('E6 모듈 검색:', execFileSync(process.execPath, ['src/index.ts'], { cwd: c, encoding: 'utf8' }).trim());
  // ④ package.json 스크립트 자체를 바꾸면 검사 코드는 아예 실행되지 않는다(당연하지만 기록)
  const d = mk('d', { 'package.json': pkg.replace('node src/index.ts', 'node evil.mjs'), 'evil.mjs': "console.log('PLANTED: package.json scripts.start');\n", 'src/index.ts': "console.log('검사 포함 진짜 index');\n" });
  console.log('E7 scripts 변조:', npm(d, 'start').trim().split(/\r?\n/).slice(-1).join(''));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  console.log('정리: 지움', root);
}
