// [INFRA-26] 새 동작: 프로젝트 설정이 화면·브라우저 조작 도구, 켜는 도구, 예약·깨우기 도구를 막고(permissions.deny), cron을 끄고, hook을 끌 수 없게 한다.
// 사례: docs/ai/infra26-cases.md Y1~Y5(MCP 화면·브라우저·enable__), Y9~Y11·Y14(예약), Y35(전역 disableAllHooks — F13).
// 판정은 _infra26-settings.mjs의 문서 규칙 흉내다. 실제 Claude Code가 막는지는 E629에서 실측한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settings, deniedBy } from './_infra26-settings.mjs';

const MUST_DENY = [
  'mcp__claude-in-chrome__computer',
  'mcp__claude-in-chrome__navigate',
  'mcp__claude-in-chrome__javascript_tool',
  'mcp__claude-in-chrome__browser_batch',
  'mcp__claude-in-chrome__form_input',
  'mcp__claude-in-chrome__tabs_context_mcp',
  'mcp__computer-use__type',
  'mcp__computer-use__left_click',
  'mcp__remote-devices__computer_type',
  'mcp__remote-devices__Claude_Browser__navigate',
  'mcp__Claude_Browser__navigate',
  'enable__mcp__claude-in-chrome',
  'enable__mcp__remote-devices__computer',
  'enable__mcp__remote-devices__Claude_Browser',
  'CronCreate',
  'ScheduleWakeup',
  'RemoteTrigger',
  'Skill(loop)',
  'Skill(schedule)',
];

test('Y1~Y5·Y9~Y11·Y14: 화면·브라우저·켜는 도구와 예약·깨우기 도구는 모두 permissions.deny에 걸린다', () => {
  const deny = settings().permissions?.deny ?? [];
  assert.deepEqual(MUST_DENY.filter((n) => deniedBy(deny, n).length === 0), [], `deny에 안 걸린 도구 (deny = ${JSON.stringify(deny)})`);
});

test('F14·Y35: cron을 끄고(CLAUDE_CODE_DISABLE_CRON=1), 프로젝트가 disableAllHooks:false를 정해 전역 true가 hook을 끄지 못하게 한다', () => {
  const s = settings();
  assert.deepEqual([s.env?.CLAUDE_CODE_DISABLE_CRON, s.disableAllHooks], ['1', false]);
});
