// [APP-8] 실측: 경로 끝 히브리어 단어 뒤의 상태 글자 "200"이 화면에서 어디에 그려지는지(지금 코드 — 구현 전 red 확인용, 구현 뒤 다시).
// 이번 빌드 앱을 WebDriver로 켜고 원시 TCP로 프록시에 보낸다. 출력: 히브리어 오른쪽 끝 x, "200" 왼쪽 x, 줄의 unicode-bidi 계산값.
// 실행: node scripts/probe/app8-bidi.mjs
import net from 'node:net';
import { build, launchApp, freePort, waitFor, rawServer, ok } from '../../test/core/_app.mjs';

const HEB = String.fromCodePoint(0x5e9, 0x5dc, 0x5d5, 0x5dd);
const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const dest = await rawServer('127.0.0.1', await freePort(), () => ok('raw-ok'));
  await new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port }, () => k.write(Buffer.from(`GET http://127.0.0.1:${dest.port}/a8/${HEB} HTTP/1.1\r\nHost: 127.0.0.1:${dest.port}\r\n\r\n`, 'utf8')));
    k.on('close', res);
    k.on('error', res);
    setTimeout(() => k.destroy(), 5000);
  });
  await dest.close();
  await waitFor(async () => (await app.rows()).some((t) => t.includes(HEB)), 5000, '히브리어 줄');
  const r = await app.script(`
    const heb = ${JSON.stringify(HEB)};
    const e = [...document.querySelectorAll('[data-flow]')].find((x) => x.textContent.includes(heb));
    const t = e.firstChild; const s = t.textContent;
    const at = (i, n) => { const g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + n); return g.getBoundingClientRect(); };
    const i = s.indexOf(heb); const j = s.indexOf(' 200', i) + 1;
    return { hebRight: at(i, heb.length).right, statusLeft: at(j, 3).left, bidi: getComputedStyle(e).unicodeBidi, dir: getComputedStyle(e).direction, text: s };`);
  console.log(JSON.stringify(r));
  console.log(r.statusLeft >= r.hebRight - 0.5 ? '상태 글자가 히브리어 오른쪽(받은 순서)' : '상태 글자가 히브리어 왼쪽으로 끌려감(재배치)');
} finally {
  await app.close();
}
