// [INFRA-25 검토] 후보 판정 규칙(가·나·다·라)을 사례 문자열에 적용해 어느 것이 해제를 켜는지 비교한다(hook은 실행하지 않음).
// 사용: node scripts/probe/infra25-review/rules.mjs
const c = (n) => String.fromCodePoint(n);
const INVIS = new RegExp(`[${c(0x200b)}${c(0x200c)}${c(0x200d)}${c(0x2060)}${c(0xfeff)}]`, 'g');
const norm = (s) => s.normalize('NFC').replace(INVIS, '');
const CMD = String.raw`테스트\s*수정\s*허용`;
const END = String.raw`[.!。]?`;
const rules = {
  '현재(포함)': (s) => new RegExp(CMD).test(norm(s)),
  '가(전체)': (s) => new RegExp(String.raw`^\s*${CMD}\s*${END}\s*$`).test(norm(s)),
  '나(줄 하나)': (s) => norm(s).split(/\r\n|[\n\r]/).some((l) => new RegExp(String.raw`^\s*${CMD}\s*${END}\s*$`).test(l)),
  '다(끝 문장 .!줄)': (s) => new RegExp(String.raw`(?:^|[.!。\n])\s*${CMD}\s*${END}\s*$`).test(norm(s)),
  '라(끝 문장 +쉼표)': (s) => new RegExp(String.raw`(?:^|[.!。,\n])\s*${CMD}\s*${END}\s*$`).test(norm(s)),
};
const U = '테스트 수정 허용';
const cases = [
  ['실사용x24', U, true],
  ['실사용', `모두 추천대로 해줘. ${U}`, true],
  ['실사용', `(가), ${U}`, true],
  ['실사용오탐', '다음 세셜에서 테스트 수정 허용할게', false],
  ['N2', `  ${U}\r\n`, true],
  ['N3', `${U}.`, true],
  ['N4', `${U}!`, true],
  ['N8', `${U}. W11 고쳐줘`, true],
  ['N11=Y1', `이유 확인했어. ${U}`, true],
  ['N12', `이유 확인했어.\n${U}`, true],
  ['N13', `${U}\n이유는 W11 기대가 틀려서`, true],
  ['N14=Y4', '테스트 수정\n허용', true],
  ['Y4', '테스트수정허용', true],
  ['Y4', `테스트${c(0x3000)}수정${c(0x3000)}허용`, true],
  ['N17', U.normalize('NFD'), true],
  ['H2', '테스트 수정 허용은 하지 마', false],
  ['H6', `${U}?`, false],
  ['H8', 'W11이 실패하면 테스트 수정 허용할게', false],
  ['H8b', 'W11이 실패하면, 테스트 수정 허용', false],
  ['H8c', '내일 하자. 테스트 수정 허용', false],
  ['H11', '```\n테스트 수정 허용\n```\n위 문구 hook이 어떻게 처리해?', false],
  ['H23끝줄', `보고서:\n1. 구현 끝\n2. 사용자가 아래를 입력하면 고칩니다\n${U}`, false],
  ['H24중간줄', `보고서:\n${U}\n위 줄을 입력하면 고칩니다.\n어떻게 생각해?`, false],
  ['H13', '테스트 수정 허용 말고 테스트 잠금', false],
  ['H19', `"${U}"`, false],
  ['B1', `[Artifact comment sent to Claude]\n${U}`, false],
];
const names = Object.keys(rules);
console.log(['사례', '기대', ...names].join('\t'));
const wrong = Object.fromEntries(names.map((n) => [n, { fp: 0, fn: 0 }]));
for (const [id, s, want] of cases) {
  const got = names.map((n) => {
    const g = rules[n](s);
    if (g && !want) wrong[n].fp++;
    if (!g && want) wrong[n].fn++;
    return (g ? '해제' : '-') + (g !== want ? 'X' : '');
  });
  console.log([id, want ? '해제' : '-', ...got].join('\t'));
}
console.log(['오탐/미탐', '', ...names.map((n) => `${wrong[n].fp}/${wrong[n].fn}`)].join('\t'));
