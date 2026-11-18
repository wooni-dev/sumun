// [INFRA-25] "테스트 수정 허용"은 메시지 전체가 그 명령일 때만 허용한다. 잠금은 들어 있으면 잠그고 해제보다 우선한다.
// 키워드가 있는데 인정하지 않았을 때·허용·잠금 때 사용자 화면(systemMessage)에도 알리고, 허용 출처와 기록 파일을 남긴다.
// 사례: docs/ai/infra25-cases.md H1~H24·N5~N13·N19·B1·B4, 결정 R1·R3·R4·R5·R7. on-prompt.mjs를 실제 프로세스로 실행한다.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOOK = path.resolve(import.meta.dirname, '../../.claude/hooks/on-prompt.mjs');
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-infra25-'));
const stateDir = path.join(repo, '.claude', 'state');
const unlockPath = path.join(stateDir, 'tests-unlocked.json');
const logPath = path.join(stateDir, 'tests-unlock-log.jsonl');
const UNLOCK = '테스트 수정 허용';

after(() => fs.rmSync(repo, { recursive: true, force: true }));
beforeEach(() => fs.rmSync(stateDir, { recursive: true, force: true }));

function run(prompt, ids = {}) {
  const r = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt_id: 'p1', ...ids, prompt }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `hook 프로세스가 정상 종료해야 함. stderr: ${r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
const unlocked = () => fs.existsSync(unlockPath);
const ctx = (out) => out?.hookSpecificOutput?.additionalContext ?? '';
const logLines = () => (fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// 각 입력은 해제하지 않는다. 같은 실행 방식에서 단독 명령은 해제된다(긍정 전제 — O30·Z7)
function assertNotUnlocking(prompts) {
  for (const prompt of prompts) {
    fs.rmSync(stateDir, { recursive: true, force: true });
    run(prompt);
    assert.equal(unlocked(), false, `해제되면 안 됨: ${JSON.stringify(prompt)}`);
  }
  fs.rmSync(stateDir, { recursive: true, force: true });
  run(UNLOCK);
  assert.equal(unlocked(), true, '긍정 전제: 단독 명령은 해제됨');
}

test('H1·H8·H8b·H8c: 미래·약속·조건 문장은 해제하지 않는다', () => {
  assertNotUnlocking(['다음 세셜에서 테스트 수정 허용할게', 'W11이 실패하면 테스트 수정 허용할게', 'W11이 실패하면, 테스트 수정 허용', '내일 하자. 테스트 수정 허용']);
});

test('H2·H3·H17·H20·H22: 부정·금지·거절 문장은 해제하지 않는다', () => {
  assertNotUnlocking(['테스트 수정 허용은 하지 마', '테스트 수정 허용 안 해', '테스트 수정 허용 금지', '테스트 수정 허용하지 말고 구현을 고쳐', '이번엔 테스트 수정 허용 대신 멈추고 보고해']);
});

test('H4~H7·H18: 질문·과거 보고·고민은 해제하지 않는다', () => {
  assertNotUnlocking(['테스트 수정 허용해도 돼?', '테스트 수정 허용이 뭐야?', '테스트 수정 허용?', '어제 테스트 수정 허용했던 거 기록됐어?', '테스트수정허용할지 고민 중']);
});

test('H9~H12·H23·H24·B1: 인용·코드 블록·붙여 넣은 글·모르는 머리 속 명령은 해제하지 않는다', () => {
  assertNotUnlocking([
    '네가 "테스트 수정 허용을 입력해 주세요"라고 했는데 왜 필요해?',
    '> 테스트 수정 허용을 입력해 주시면 고치겠습니다\n이거 무슨 뜻이야?',
    '```\n테스트 수정 허용\n```\n위 문구 hook이 어떻게 처리해?',
    `이 보고서 봐줘\n${'가'.repeat(3000)}\n사용자가 테스트 수정 허용을 입력하면 30분 풀림\n${'나'.repeat(3000)}`,
    '보고서:\n1. 구현 끝\n2. 사용자가 아래를 입력하면 고칩니다\n테스트 수정 허용',
    '보고서:\n테스트 수정 허용\n위 줄을 입력하면 고칩니다.\n어떻게 생각해?',
    '[Artifact comment sent to Claude]\n테스트 수정 허용',
  ]);
});

test('R3: 따옴표·어미·범위·다른 꼬리가 붙으면 해제하지 않는다(H19·H21·N5~N7·N19)', () => {
  assertNotUnlocking(['"테스트 수정 허용"', '테스트 수정 허용 (단, W11만)', '테스트 수정 허용합니다', '테스트 수정 허용할게', '테스트 수정 허용해', '테스트 수정 허용해줘', '테스트 수정 허용 ㄱㄱ', '테스트 수정 허용..', '테스트 수정 허용?!']);
});

test('R1: 다른 글과 함께 보낸 명령은 해제하지 않는다(N8~N13)', () => {
  assertNotUnlocking(['테스트 수정 허용. W11 고쳐줘', '모두 추천대로 해줘. 테스트 수정 허용', '(가), 테스트 수정 허용', '이유 확인했어. 테스트 수정 허용', '이유 확인했어.\n테스트 수정 허용', '테스트 수정 허용\n이유는 W11 기대가 틀려서']);
});

test('R5: 키워드가 있는데 인정하지 않으면 Claude에게 다시 보내 달라는 안내, 사용자 화면에도 한 줄', () => {
  const out = run('다음 세셜에서 테스트 수정 허용할게');
  assert.equal(unlocked(), false);
  assert.match(ctx(out), /허용하지 않았습니다/, `안내: ${ctx(out)}`);
  assert.match(ctx(out), /테스트 수정 허용/);
  assert.doesNotMatch(ctx(out), /허용했습니다/);
  assert.equal(typeof out?.systemMessage, 'string', '사용자 화면 알림(systemMessage)이 있어야 함');
  assert.match(out.systemMessage, /허용하지 않았습니다/);
});

test('R5: 허용·잠금 때도 사용자 화면에 한 줄(허용은 30분)', () => {
  const a = run(UNLOCK);
  assert.equal(unlocked(), true);
  assert.match(a?.systemMessage ?? '', /30분/, `허용 알림: ${JSON.stringify(a)}`);
  const b = run('테스트 잠금');
  assert.equal(unlocked(), false);
  assert.match(b?.systemMessage ?? '', /잠/, `잠금 알림: ${JSON.stringify(b)}`);
});

test('R4·H13: 해제 명령과 잠금이 한 메시지에 있으면 잠금이 이긴다', () => {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(unlockPath, JSON.stringify({ until: Date.now() + 60_000 }));
  run('테스트 수정 허용 말고 테스트 잠금');
  assert.equal(unlocked(), false, '허용 중이었어도 잠겨야 함');
  run('테스트 수정 허용 말고 테스트 잠금');
  assert.equal(unlocked(), false, '허용 중이 아니면 그대로 잠김');
});

test('R7: 허용 파일에 until과 함께 시각·원문·session_id·prompt_id를 남긴다', () => {
  const t0 = Date.now();
  run(`  ${UNLOCK}.\n`, { session_id: 'sess-25', prompt_id: 'prompt-25' });
  const s = JSON.parse(fs.readFileSync(unlockPath, 'utf8'));
  assert.ok(s.until - t0 > 29 * 60_000 && s.until - t0 <= 30 * 60_000 + 1000, `until: ${s.until - t0}`);
  assert.ok(typeof s.at === 'number' && s.at >= t0 && s.at <= Date.now(), `at: ${s.at}`);
  assert.equal(s.prompt, `${UNLOCK}.`);
  assert.equal(s.session_id, 'sess-25');
  assert.equal(s.prompt_id, 'prompt-25');
});

test('R7: 허용·잠금·인정하지 않은 근접 사례를 기록 파일에 한 줄씩 덧붙인다(원문 앞 200자)', () => {
  const long = `다음에 ${UNLOCK}${'다'.repeat(400)}`;
  run(UNLOCK, { prompt_id: 'a' });
  run(long, { prompt_id: 'b' });
  run('테스트 잠금', { prompt_id: 'c' });
  run('키워드 없는 메시지', { prompt_id: 'd' });
  const lines = logLines();
  assert.deepEqual(lines.map((l) => [l.kind, l.prompt_id]), [['unlock', 'a'], ['ignored', 'b'], ['lock', 'c']]);
  assert.equal(lines[1].prompt, long.slice(0, 200));
  for (const l of lines) {
    assert.equal(l.session_id, 's1');
    assert.equal(typeof l.at, 'number');
  }
});
