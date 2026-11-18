// [INFRA-22] 회귀: 사람이 친 메시지에서는 on-prompt.mjs가 지금처럼 결정한다(구현 전에도 통과해야 정상).
// 사례: docs/ai/infra22-cases.md Y1~Y11, V16·V17.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOOK = path.resolve(import.meta.dirname, '../../.claude/hooks/on-prompt.mjs');
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-infra22r-'));
const stateDir = path.join(repo, '.claude', 'state');
const unlockPath = path.join(stateDir, 'tests-unlocked.json');
const streakPath = path.join(stateDir, 'test-streak.json');
const NBSP = String.fromCharCode(0xa0);
const IDEO = String.fromCharCode(0x3000);

after(() => fs.rmSync(repo, { recursive: true, force: true }));
beforeEach(() => fs.rmSync(stateDir, { recursive: true, force: true }));

function stateA() {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(streakPath, JSON.stringify({ counts: { 'test/a.test.ts::x': 3 } }));
}
function runRaw(payload) {
  const r = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt_id: 'p1', ...payload }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `hook 프로세스가 정상 종료해야 함(Y9). stderr: ${r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
const counts = () => JSON.parse(fs.readFileSync(streakPath, 'utf8')).counts;

test('Y4: 붙여 쓴·줄바꿈·전각 공백·NBSP 사이 키워드도 사람 입력이면 해제한다', () => {
  for (const prompt of ['테스트수정허용', '테스트 수정\n허용', `테스트${IDEO}수정${IDEO}허용`, `테스트${NBSP}수정${NBSP}허용`]) {
    fs.rmSync(stateDir, { recursive: true, force: true });
    runRaw({ prompt });
    assert.equal(fs.existsSync(unlockPath), true, `해제되어야 함: ${JSON.stringify(prompt)}`);
  }
});

test('Y5·Y6·Y11: 앞뒤 공백, 문장 중간의 태그 글자, <div>·<task-id>로 시작, /loop 첫 입력은 사람 입력으로 셈을 비운다', () => {
  for (const prompt of ['  계속해\n', '로그에 <agent-message from="x">가 보이는데 왜야? 계속해', '<div>가 깨져. 계속해', '<task-id> 뭐야? 계속해', '/loop 5m 계속해']) {
    stateA();
    const out = runRaw({ prompt });
    assert.deepEqual(counts(), {}, `비워져야 함: ${JSON.stringify(prompt)}`);
    assert.match(out?.hookSpecificOutput?.additionalContext ?? '', /초기화했습니다/);
  }
});

test('Y7: 셈 파일이 없거나 비어 있으면 사람 입력에 아무것도 쓰지 않고 출력도 없다', () => {
  assert.equal(runRaw({ prompt: '계속해' }), null);
  assert.equal(fs.existsSync(streakPath), false);
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(streakPath, JSON.stringify({ counts: {} }));
  assert.equal(runRaw({ prompt: '계속해' }), null);
  // 긍정 전제(O30): 셈이 있으면 출력이 생긴다
  stateA();
  assert.notEqual(runRaw({ prompt: '계속해' }), null);
});

test('Y8·Y10: 사람의 해제 입력은 만료된 해제를 새 30분으로 바꾸고 정해진 출력 모양을 낸다', () => {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(unlockPath, JSON.stringify({ until: Date.now() - 1 }));
  // [INFRA-25] 허용은 메시지 전체가 명령일 때만(R1·R8) — 입력을 단독 명령으로. 문장 속 키워드는 infra25-prompt.test.mjs가 "해제 안 함"을 본다
  const out = runRaw({ prompt: '테스트 수정 허용' });
  assert.equal(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(out.hookSpecificOutput.additionalContext, /30분간 허용했습니다/);
  const remain = JSON.parse(fs.readFileSync(unlockPath, 'utf8')).until - Date.now();
  assert.ok(remain > 29 * 60_000 && remain <= 30 * 60_000, `남은 시간: ${remain}ms`);
});

test('자동 턴이라도 키워드가 없고 셈이 비어 있으면 출력이 없다(Q3 — 소음 없음)', () => {
  assert.equal(runRaw({ prompt: '<task-notification>\n<task-id>b9</task-id>\n</task-notification>' }), null);
  // 긍정 전제(O30): 같은 실행 방식으로 사람 해제 입력은 출력을 낸다
  assert.notEqual(runRaw({ prompt: '테스트 수정 허용' }), null);
});
