// [INFRA-26] 회귀(구현 전에도 통과해야 정상, O9): 정당한 도구는 deny에 걸리지 않고, 기존 hook 셋과 allow는 그대로다.
// 사례: docs/ai/infra26-cases.md Z3(Agent·SendMessage — 하위 에이전트), Z4(백그라운드·Monitor), Z5. 긍정 전제(O30): 판정 함수가 glob·괄호 규칙을 실제로 맞춘다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settings, deniedBy, ruleHits } from './_infra26-settings.mjs';

test('긍정 전제: 이름 glob과 괄호 규칙 판정이 동작한다', () => {
  assert.deepEqual(
    [ruleHits('mcp__x__*', 'mcp__x__a'), ruleHits('mcp__x__*', 'mcp__y__a'), ruleHits('enable__*', 'enable__mcp__z'), ruleHits('Skill(loop)', 'Skill(loop)'), ruleHits('Skill(loop)', 'Skill(code-review)'), ruleHits('Cron*', 'CronCreate'), ruleHits('CronCreate', 'CronList')],
    [true, false, true, true, false, true, false],
  );
});

test('Z3~Z5: 정당한 도구는 deny에 걸리지 않고, 기존 hook(PreToolUse·PostToolUse·UserPromptSubmit)과 allow는 그대로', () => {
  const s = settings();
  const OK = ['Read', 'Edit', 'Write', 'Bash', 'PowerShell', 'Grep', 'Glob', 'Agent', 'SendMessage', 'TaskCreate', 'TaskStop', 'Monitor', 'Skill(code-review)', 'Artifact', 'ToolSearch', 'mcp__claude_ai_Claude_Docs__read', 'ReadNotifications'];
  assert.deepEqual(OK.filter((n) => deniedBy(s.permissions?.deny, n).length > 0), [], '정당한 도구가 deny에 걸림');
  const cmds = (ev) => (s.hooks?.[ev] ?? []).flatMap((h) => (h.hooks ?? []).map((x) => x.command));
  assert.deepEqual(
    {
      pre: cmds('PreToolUse'),
      preMatcher: s.hooks?.PreToolUse?.[0]?.matcher,
      post: cmds('PostToolUse'),
      prompt: cmds('UserPromptSubmit'),
      allow: s.permissions?.allow,
    },
    {
      pre: ['node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard.mjs"'],
      preMatcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell',
      post: ['node "$CLAUDE_PROJECT_DIR/.claude/hooks/verify-tests.mjs"', 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/commit-check.mjs"'],
      prompt: ['node "$CLAUDE_PROJECT_DIR/.claude/hooks/on-prompt.mjs"'],
      allow: ['Read(//d/secretary/ai-research/**)'],
    },
  );
});
