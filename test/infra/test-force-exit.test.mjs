// [INFRA-18] 테스트가 끝난 뒤 열린 서버가 남아도 테스트 파일 프로세스가 끝나고, 실패는 실패로 보고된다(--test-force-exit).
// 실행기(scripts/test.mjs)는 상태 파일을 쓰므로 직접 돌리지 않고, 실행기가 쓰는 인자(scripts/node-test-args.mjs)로 임시 폴더에서 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nodeTestArgs } from '../../scripts/node-test-args.mjs';

const LEAK = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
test('열린 서버를 남김(MODE)', async () => {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  assert.equal(MODE === 'pass', true, '이 테스트의 결과');
});
`;

function runFixture(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-infra18-'));
  const file = path.join(dir, `leak-${mode}.test.mjs`);
  fs.writeFileSync(file, LEAK.replaceAll('MODE', JSON.stringify(mode)));
  const junit = path.join(dir, 'junit.xml');
  const t0 = Date.now();
  // 파일은 cwd 기준 상대 경로로(Windows 절대 경로는 glob으로 읽혀 아무것도 돌지 않았다)
  // 바깥 node --test가 물려주는 NODE_TEST_CONTEXT를 빼야 실행기처럼 독립 실행이 된다(있으면 아무것도 돌지 않고 끝났다)
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, nodeTestArgs(junit, [path.basename(file)]), { cwd: dir, env, encoding: 'utf8', timeout: 20000 });
  const ms = Date.now() - t0;
  const xml = fs.existsSync(junit) ? fs.readFileSync(junit, 'utf8') : '';
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return { r, ms, xml };
}

test('실행기 인자에 --test-force-exit가 있다', () => {
  assert.equal(nodeTestArgs('j.xml', ['a.test.mjs']).includes('--test-force-exit'), true);
});

test('통과한 테스트가 서버를 남겨도 20초 안에 끝나고 종료 코드 0', () => {
  const { r, ms, xml } = runFixture('pass');
  assert.equal(r.error?.code ?? null, null, `시간 안에 끝남(${ms}ms)`);
  assert.equal(/<testcase [^>]*name="열린 서버를 남김/.test(xml), true, '긍정 전제: 임시 테스트 1개가 실제로 돌았음');
  assert.equal(r.status, 0, `종료 코드: ${r.status}\n${r.stdout}`);
});

test('실패한 테스트가 서버를 남겨도 20초 안에 끝나고 실패가 보고된다', () => {
  const { r, ms, xml } = runFixture('fail');
  assert.equal(r.error?.code ?? null, null, `시간 안에 끝남(${ms}ms)`);
  assert.equal(r.status, 1, `종료 코드 1: ${r.status}`);
  assert.equal(/<failure/.test(xml), true, 'junit에 failure 기록(멈춤 장치가 셀 수 있음)');
});
