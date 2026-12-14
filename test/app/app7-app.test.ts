// [APP-7] 실제 앱 창: 숨은 문자는 ⟨U+XXXX⟩로 그려 줄이 뒤집히지 않고(X7·Z4), 호스트는 punycode·유니코드 함께 + 섞인 문자 경고(X8·Z7).
// 이번 빌드 앱을 WebDriver로 켜고, 원시 TCP·curl 요청을 프록시로 보낸다. 사례 docs/ai/app-cases.md X7·X8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl, rawServer } from '../core/_app.mjs';

const RLO = String.fromCharCode(0x202e);
const CYR_A = String.fromCharCode(0x430);
const utf8AsLatin1 = (s) => Buffer.from(s, 'utf8').toString('latin1');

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

test('X7·X8 실제 앱: 숨은 문자 표시·뒤집힘 없음·상세 헤더와 본문 표시, xn--·유니코드 호스트에 서로의 형태와 경고', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const line = async (needle) => (await app.rows()).find((t) => t.includes(needle));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');

    // X7: 경로의 U+202E — 응답 헤더·본문에도 U+202E(UTF-8 바이트)
    const dest = await rawServer('127.0.0.1', await freePort(), () => {
      const body = utf8AsLatin1(`body${RLO}mark`);
      return `HTTP/1.1 200 OK\r\nX-Mark: ${utf8AsLatin1(`hdr${RLO}mark`)}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`;
    });
    let r;
    try {
      r = await raw(port, Buffer.from(`GET http://127.0.0.1:${dest.port}/a${RLO}gnp.exe HTTP/1.1\r\nHost: 127.0.0.1:${dest.port}\r\n\r\n`, 'utf8'));
    } finally {
      await dest.close();
    }
    assert.equal(r.startsWith('HTTP/1.1 200'), true, `중계: ${r.split('\r\n')[0]}`);
    // 줄 배치는 상태 " 200"이 붙은 뒤에 잰다(INFRA-42 — 붙기 전이면 j=0으로 잘못 잼)
    await waitFor(async () => { const t = await line('gnp.exe'); return t != null && t.indexOf(' 200', t.indexOf('exe')) >= 0; }, 5000, 'U+202E 경로 줄(exe 뒤 상태 " 200")');
    const l = await line('gnp.exe');
    assert.equal(l.includes('⟨U+202E⟩'), true, `줄에 보이는 표시: ${JSON.stringify(l)}`);
    assert.equal(l.includes(RLO), false, '줄 글자에 U+202E 그대로 없음');
    assert.equal(await app.script('const e = [...document.querySelectorAll("[data-flow]")].find((x) => x.textContent.includes("gnp.exe")); return e ? e.dataset.hidden : null;'), '1', '줄의 숨은 문자 수 data-hidden=1');
    // 뒤집힘 없음: 상태 글자 "200"이 URL 끝 "exe"보다 오른쪽
    const xs = await app.script(`
      const e = [...document.querySelectorAll('[data-flow]')].find((x) => x.textContent.includes('gnp.exe'));
      const t = e.firstChild; const s = t.textContent;
      const at = (i, n) => { const g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + n); return g.getBoundingClientRect(); };
      const i = s.indexOf('exe'); const j = s.indexOf(' 200', i) + 1;
      return [at(i, 3).right, at(j, 3).left];`);
    assert.ok(xs[1] >= xs[0], `상태 글자 x(${xs[1]})가 URL 끝 x(${xs[0]})보다 오른쪽`);

    // 상세: 헤더 값과 본문에도 표시
    assert.equal(await app.script('const e = [...document.querySelectorAll("[data-flow]")].find((x) => x.textContent.includes("gnp.exe")); if (!e) return false; e.click(); return true;'), true);
    await waitFor(async () => (await app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : "";'))?.includes('hdr⟨U+202E⟩mark'), 5000, '상세 헤더 값 hdr⟨U+202E⟩mark');
    const body = await app.script('const e = document.querySelector(\'[data-detail-body="resp"]\'); return e ? e.textContent : null;');
    assert.equal(body, 'body⟨U+202E⟩mark', '상세 본문에 표시');
    assert.equal((await app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : "";')).includes(RLO), false, '상세 글자에 U+202E 그대로 없음');

    // X8: xn-- 호스트(.invalid — 바깥으로 나가지 않고 이름 해석 실패 줄) — 유니코드형과 섞인 문자 경고
    await curl(['-x', `http://127.0.0.1:${port}`, 'http://xn--pple-43d.invalid/x7-puny']);
    await waitFor(async () => (await line('x7-puny')) != null, 10000, 'xn-- 줄');
    const p = await line('x7-puny');
    assert.equal(p.includes(`${CYR_A}pple.invalid`), true, `유니코드형: ${p}`);
    assert.equal(p.includes('섞인 문자'), true, `경고: ${p}`);

    // X8: 유니코드 원문 호스트(코어가 400) — punycode
    await raw(port, Buffer.from(`GET http://${CYR_A}pple.invalid/x7-uni HTTP/1.1\r\nHost: ${CYR_A}pple.invalid\r\n\r\n`, 'utf8'));
    await waitFor(async () => (await line('x7-uni')) != null, 5000, '유니코드 호스트 줄');
    const u = await line('x7-uni');
    assert.equal(u.includes('xn--pple-43d.invalid'), true, `punycode: ${u}`);

    // 긍정 대조: 평범한 이름 줄은 꼬리표·경고·표시 없음
    await curl(['-x', `http://127.0.0.1:${port}`, 'http://localhost:1/x7-plain']);
    await waitFor(async () => (await line('x7-plain')) != null, 5000, '평범한 줄');
    const n = await line('x7-plain');
    assert.equal(/⟨U\+|섞인 문자|punycode|유니코드/.test(n), false, `평범한 줄은 그대로: ${n}`);
  } finally {
    await app.close();
  }
});
