// [INFRA-21 검토] node --test 경계 동작 실측. 저장소 test/·.claude/state/는 건드리지 않는다.
// 실행: node scripts/probe/infra21-review/edge.mjs
// 임시 폴더(os.tmpdir) 안에 가짜 테스트 파일을 만들고, scripts/node-test-args.mjs와 같은 인자로 node --test를 돌린다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nodeTestArgs } from '../../node-test-args.mjs';
import { parseJunit } from '../../streak.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra21-review-'));
const w = (rel, s) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), s); };
w('test/a/ok.test.mjs', "import {test} from 'node:test'; test('ok', () => {});\n");
w('test/a/heavy.test.mjs', "import {test} from 'node:test'; test('heavy', () => {});\n");
w('test/a/crash.test.mjs', "throw new Error('load fail');\n");
w('test/a/exit.test.mjs', "import {test} from 'node:test'; test('t', () => { process.exit(0); });\n");
w('test/a/empty.test.mjs', "// 테스트 없음\n");
w('scripts/probe/x.test.mjs', "import {test} from 'node:test'; test('probe-file', () => {});\n");
w('other.test.mjs', "import {test} from 'node:test'; test('root-file', () => {});\n");

function run(name, targets, extra = []) {
  const junit = path.join(dir, `j-${name}.xml`);
  const r = spawnSync(process.execPath, [...nodeTestArgs(junit, targets).slice(0, 1), ...extra, ...nodeTestArgs(junit, targets).slice(1)], { cwd: dir, encoding: 'utf8' });
  const has = fs.existsSync(junit);
  const res = has ? parseJunit(fs.readFileSync(junit, 'utf8'), dir) : null;
  console.log(`\n== ${name}: targets=${JSON.stringify(targets)} extra=${JSON.stringify(extra)}`);
  console.log(`   종료 ${r.status}, junit ${has ? '있음' : '없음'}, 결과 ${JSON.stringify(res)}`);
  if (!has || (res && res.length === 0)) console.log('   stderr/out 끝:', (r.stderr + r.stdout).trim().split('\n').slice(-3).join(' | '));
}

run('빈 대상(인자 없음)', []);
run('없는 파일', ['test/a/nope.test.mjs']);
run('없는 파일+있는 파일', ['test/a/nope.test.mjs', 'test/a/ok.test.mjs']);
run('로드 실패 파일', ['test/a/crash.test.mjs']);
run('테스트 중 process.exit(0)', ['test/a/exit.test.mjs']);
run('테스트 없는 파일', ['test/a/empty.test.mjs']);
run('glob 인자', ['test/a/*.test.mjs']);
run('대소문자 다른 경로', ['TEST/A/OK.test.mjs']);
run('같은 파일 두 번', ['test/a/ok.test.mjs', './test/a/ok.test.mjs']);
run('역슬래시 경로', ['test\\a\\ok.test.mjs']);
run('동시성 1', ['test/a/ok.test.mjs', 'test/a/heavy.test.mjs'], ['--test-concurrency=1']);
fs.rmSync(dir, { recursive: true, force: true });
