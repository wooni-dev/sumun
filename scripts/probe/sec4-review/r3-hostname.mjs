// [SEC-4 검토] 이 PC 자기 이름(os.hostname())을 OS가 어떻게 푸는가 — 범위 ID(%) 주소가 나오는지. 주소 값은 출력하지 않는다.
// Windows는 자기 컴퓨터 이름을 DNS에 묻기 전에 자기 인터페이스 주소로 답한다 [추측 — 결과로 확인].
// 실행: node scripts/probe/sec4-review/r3-hostname.mjs
import dns from 'node:dns';
import os from 'node:os';
const kind = (a) => (a.includes('%') ? 'v6 범위ID(%)' : a === '::1' ? '::1' : a.startsWith('127.') ? '127/8' : a.startsWith('fe80') ? 'fe80(범위ID 없음)' : a.includes(':') ? 'v6 기타' : /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) ? 'v4 사설' : 'v4 기타');
for (const h of [os.hostname(), 'localhost']) {
  try {
    const r = await dns.promises.lookup(h, { all: true });
    console.log(h === 'localhost' ? 'localhost' : '(컴퓨터 이름)', '→', r.map((x) => kind(x.address)).join(', '));
  } catch (e) {
    console.log(h === 'localhost' ? 'localhost' : '(컴퓨터 이름)', '→', e.code);
  }
}
