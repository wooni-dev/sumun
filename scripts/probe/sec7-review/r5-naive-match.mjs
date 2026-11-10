// [SEC-7 검토] "시스템 프록시 문자열이 sumun 포트를 가리키나"를 문자열 포함으로 판정할 때의 오탐·누락을 흉내 낸 값으로 본다(레지스트리를 쓰지 않음).
//   node scripts/probe/sec7-review/r5-naive-match.mjs
// 실제로 닿는지는 r4-chrome-forms.mjs(Chrome)로 확인했다. 여기서는 단순 검사의 판정만.
const naive = (s, P) => s.includes(`127.0.0.1:${P}`) || s.toLowerCase().includes(`localhost:${P}`);
const rows = [
  // [설명, 문자열, sumun 포트, 실제로 sumun 포트에 닿는가(r4 결과·포트 규칙으로 판단)]
  ['포트 앞부분 일치', '127.0.0.1:8080', 808, false],
  ['다른 프로토콜만(ftp)', 'ftp=127.0.0.1:8080', 8080, false],
  ['ProxyEnable=0인데 문자열만 남음', '127.0.0.1:8080', 8080, false],
  ['PAC 주소가 sumun 포트(ProxyServer 아님)', 'http://127.0.0.1:8080/proxy.pac', 8080, true],
  ['IPv6 표기', '[::1]:8080', 8080, true],
  ['127.1 줄임', '127.1:8080', 8080, true],
  ['앞자리 0', '127.0.0.1:08080', 8080, true],
];
for (const [what, s, P, real] of rows) console.log(`${what}: ${JSON.stringify(s)} P=${P} → 단순 검사 ${naive(s, P) ? '가리킴' : '아님'}, 실제 ${real ? '닿음' : '안 닿음'}${naive(s, P) !== real ? '  ← 어긋남' : ''}`);
