// [INFRA-25] 회귀(구현 전에도 통과): 단독 명령의 변형은 계속 해제, 잠금은 들어 있으면 잠금, 셈 초기화는 사람 메시지면 그대로,
// 출력 모양 그대로. 사례: docs/ai/infra25-cases.md Z1·Z2·Z4·Z5·Z6, N1~N4·N15·N17·N18·N21·N22, H14~H16, R2·R4·R9·R11.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOOK = path.resolve(import.meta.dirname, '../../.claude/hooks/on-prompt.mjs');
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-infra25r-'));
const stateDir = path.join(repo, '.claude', 'state');
const unlockPath = path.join(stateDir, 'tests-unlocked.json');
const streakPath = path.join(stateDir, 'test-streak.json');
const UNLOCK = '테스트 수정 허용';
const ch = (c) => String.fromCharCode(c);
const IDEO = ch(0x3000);
const NBSP = ch(0xa0);
const ZWSP = ch(0x200b);

after(() => fs.rmSync(repo, { recursive: true, force: true }));
beforeEach(() => fs.rmSync(stateDir, { recursive: true, force: true }));

function run(prompt) {
  const r = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt_id: 'p1', prompt }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `hook 프로세스가 정상 종료해야 함. stderr: ${r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
const unlocked = () => fs.existsSync(unlockPath);
function unlockFor(ms) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(unlockPath, JSON.stringify({ until: Date.now() + ms }));
}

test('Z1·R2·R3: 단독 명령과 그 공백·끝 부호·정규화 변형은 30분 해제한다', () => {
  const variants = [UNLOCK, `  ${UNLOCK}\r\n`, `${UNLOCK}.`, `${UNLOCK}!`, `${UNLOCK}。`, '테스트수정허용', '테스트 수정허용', '테스트 수정\n허용',
    `테스트${IDEO}수정${IDEO}허용`, `테스트${NBSP}수정${NBSP}허용`, UNLOCK.normalize('NFD'), `테스트${ZWSP}수정 허용`];
  for (const prompt of variants) {
    fs.rmSync(stateDir, { recursive: true, force: true });
    const t0 = Date.now();
    run(prompt);
    assert.equal(unlocked(), true, `해제되어야 함: ${JSON.stringify(prompt)}`);
    const remain = JSON.parse(fs.readFileSync(unlockPath, 'utf8')).until - t0;
    assert.ok(remain > 29 * 60_000 && remain <= 30 * 60_000 + 1000, `남은 시간: ${remain}ms`);
  }
});

test('Z5·R9: 이미 허용 중이어도 단독 명령은 새 30분으로, 출력 모양은 그대로', () => {
  unlockFor(60_000);
  const out = run(UNLOCK);
  assert.equal(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(out.hookSpecificOutput.additionalContext, /30분간 허용했습니다/);
  const remain = JSON.parse(fs.readFileSync(unlockPath, 'utf8')).until - Date.now();
  assert.ok(remain > 29 * 60_000, `남은 시간: ${remain}ms`);
});

test('Z2·N21·N22·R4: 허용 중에 잠금이 들어 있으면 잠근다(H14·H16 포함)', () => {
  for (const prompt of ['테스트 잠금', '테스트 잠금.', '테스트 잠금은 아직 하지 마', '테스트 잠금이 뭐야?']) {
    unlockFor(60_000);
    run(prompt);
    assert.equal(unlocked(), false, `잠겨야 함: ${JSON.stringify(prompt)}`);
  }
});

test('H15: "테스트 잠금 해제해줘"는 해제가 되지 않는다(허용 중이면 잠금, 아니면 그대로)', () => {
  run('테스트 잠금 해제해줘');
  assert.equal(unlocked(), false, '허용 중이 아니면 해제 파일이 생기지 않음');
  unlockFor(60_000);
  run('테스트 잠금 해제해줘');
  assert.equal(unlocked(), false, '허용 중이면 잠김');
  run(UNLOCK);
  assert.equal(unlocked(), true, '긍정 전제: 단독 명령은 해제됨');
});

test('Z4·R11: 셈이 있으면 사람 메시지는 내용과 상관없이 셈을 비운다(인정하지 않은 근접 사례도)', () => {
  for (const prompt of ['계속해', '다음 세셜에서 테스트 수정 허용할게', UNLOCK]) {
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(streakPath, JSON.stringify({ counts: { 'test/a.test.ts::x': 3 } }));
    const out = run(prompt);
    assert.deepEqual(JSON.parse(fs.readFileSync(streakPath, 'utf8')).counts, {}, `비워져야 함: ${prompt}`);
    assert.match(out?.hookSpecificOutput?.additionalContext ?? '', /초기화했습니다/);
  }
});

test('Z6: 셈이 없고 키워드도 없는 사람 메시지는 출력·상태 파일이 없다', () => {
  assert.equal(run('이어서 해'), null);
  assert.equal(unlocked(), false);
  assert.notEqual(run(UNLOCK), null, '긍정 전제: 단독 명령은 출력이 있음');
});
