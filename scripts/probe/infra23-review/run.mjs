// [INFRA-23 검토] 파일 하나씩 node --test로 돌릴 때 junit 키·종료 코드가 묶어 돌릴 때와 같은지 본다
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { nodeTestArgs } from '../../node-test-args.mjs';
import { parseJunit } from '../../streak.mjs';
const root = path.resolve(import.meta.dirname, '..', '..', '..');
const fx = ['a', 'load', 'exit', 'empty'].map((n) => `scripts/probe/infra23-review/fx/${n}.test.mjs`);
const out = path.join(import.meta.dirname, 'out');
fs.mkdirSync(out, { recursive: true });
function run(list, tag, extra = []) {
  const j = path.join(out, `${tag}.xml`);
  fs.rmSync(j, { force: true });
  const r = spawnSync(process.execPath, nodeTestArgs(j, [...extra, ...list]), { cwd: root, encoding: 'utf8' });
  const res = fs.existsSync(j) ? parseJunit(fs.readFileSync(j, 'utf8'), root) : null;
  console.log(tag, 'status', r.status, 'junit', res ? JSON.stringify(res.map((x) => `${x.key.replace('scripts/probe/infra23-review/fx/', '')}=${x.failed ? 'F' : 'P'}`)) : '없음');
}
run(fx, 'together', ['--test-concurrency=1']);
for (const f of fx) run([f], 'single-' + path.basename(f), ['--test-concurrency=1']);
