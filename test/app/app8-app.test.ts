// [APP-8] 실제 앱 창: 범주로 넓힌 숨은 문자 표시(U+2062), 경로 끝 히브리어가 뒤의 상태 글자를 앞으로 끌어오지 않음(줄 방향 고정),
// 63자 넘는 xn-- 꼬리표는 길이 경고. 이번 빌드 앱을 WebDriver로 켜고 원시 TCP로 프록시에 보낸다. 근거: APP 보고서 결정 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, rawServer, ok } from '../core/_app.mjs';

const ITIMES = String.fromCodePoint(0x2062);
const HEB = String.fromCodePoint(0x5e9, 0x5dc, 0x5d5, 0x5dd);
const longHost = new URL(`http://${String.fromCodePoint(0x430).repeat(70)}.invalid/`).hostname;

function raw(port, bytes) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(bytes));
    setTimeout(() => k.destroy(), 5000);
  });
}

test('결정 1 실제 앱: U+2062 표시, 히브리어 뒤 상태 글자 자리 그대로, 긴 xn-- 길이 경고', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const line = async (needle) => (await app.rows()).find((t) => t.includes(needle));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const dest = await rawServer('127.0.0.1', await freePort(), () => ok('raw-ok'));
    try {
      const r1 = await raw(port, Buffer.from(`GET http://127.0.0.1:${dest.port}/c${ITIMES}d HTTP/1.1\r\nHost: 127.0.0.1:${dest.port}\r\n\r\n`, 'utf8'));
      assert.equal(r1.startsWith('HTTP/1.1 200'), true, `U+2062 경로 중계: ${r1.split('\r\n')[0]}`);
      const r2 = await raw(port, Buffer.from(`GET http://127.0.0.1:${dest.port}/a8/${HEB} HTTP/1.1\r\nHost: 127.0.0.1:${dest.port}\r\n\r\n`, 'utf8'));
      assert.equal(r2.startsWith('HTTP/1.1 200'), true, `히브리어 경로 중계: ${r2.split('\r\n')[0]}`);
    } finally {
      await dest.close();
    }

    // U+2062(보이지 않는 곱셈 기호): 표시와 data-hidden
    await waitFor(async () => (await line('/c')) != null && (await line('d 200')) != null, 5000, 'U+2062 경로 줄');
    const l1 = (await app.rows()).find((t) => t.includes('/c') && t.includes('d 200'));
    assert.equal(l1.includes(`/c⟨U+2062⟩d`), true, `줄에 표시: ${JSON.stringify(l1)}`);
    assert.equal(await app.script('const e = [...document.querySelectorAll("[data-flow]")].find((x) => x.textContent.includes("/c") && x.textContent.includes("d 200")); return e ? e.dataset.hidden : null;'), '1');

    // 줄 방향: 히브리어 단어 뒤의 상태 "200"이 그 단어 오른쪽 끝보다 오른쪽(받은 순서 그대로)
    // [WID-6] 줄이 생긴 것만이 아니라 상태 칸(200)이 그려진 뒤 위치를 잰다
    await waitFor(async () => String((await line(HEB)) ?? '').includes(' 200'), 5000, '히브리어 경로 줄(상태 칸 200까지)');
    const xs = await app.script(`
      const heb = ${JSON.stringify(HEB)};
      const e = [...document.querySelectorAll('[data-flow]')].find((x) => x.textContent.includes(heb));
      const t = e.firstChild; const s = t.textContent;
      const at = (i, n) => { const g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + n); return g.getBoundingClientRect(); };
      const i = s.indexOf(heb); const j = s.indexOf(' 200', i) + 1;
      return [at(i, heb.length).right, at(j, 3).left, s];`);
    assert.ok(xs[1] >= xs[0] - 0.5, `상태 글자 x(${xs[1]})가 히브리어 오른쪽 끝 x(${xs[0]}) 이상: ${JSON.stringify(xs[2])}`);

    // 63자 넘는 xn-- 꼬리표(.invalid — 이름 해석 실패 줄): 해독하지 않고 길이 경고
    await raw(port, Buffer.from(`GET http://${longHost}/a8-long HTTP/1.1\r\nHost: ${longHost}\r\n\r\n`, 'latin1'));
    await waitFor(async () => (await line('a8-long')) != null, 10000, '긴 xn-- 줄');
    const l3 = await line('a8-long');
    assert.equal(l3.includes('⚠ 이름이 DNS 길이 제한을 넘음'), true, `길이 경고: ${l3}`);
    assert.equal(l3.includes('[유니코드'), false, `해독하지 않음: ${l3}`);
  } finally {
    await app.close();
  }
});
