// [INFRA-26] 설정 테스트 도우미: 실제 .claude/settings.json을 읽고, 문서의 권한 규칙(이름 glob — `*`는 아무 글자, 괄호 규칙은 그 모양 그대로)으로
// 도구 이름이 deny에 걸리는지 판정한다(code.claude.com/docs/en/permissions — docs/ai/infra26-cases.md F9). 실제 Claude Code 판정은 아니다(O31 실측은 E629).
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
export const settings = () => JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));

const globRe = (pat) => new RegExp(`^${pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`);
// rule 하나가 도구 이름(괄호 없는 이름) 또는 괄호 규칙(Skill(loop))에 걸리는가
export function ruleHits(rule, name) {
  if (rule.includes('(') || name.includes('(')) return rule === name;
  return globRe(rule).test(name);
}
export const deniedBy = (rules, name) => (rules ?? []).filter((r) => ruleHits(r, name));
