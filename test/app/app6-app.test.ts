// [APP-6] 실제 앱(이번 빌드 sumun.exe): 다른 사이트에서 이 PC 주소로 보낸 요청은 403, 그 줄에 고정 안내(Q8 — 출처 글자 되비춤 없음, 링크·버튼 없음).
// 판정 변형은 test/app/private_net.rs, 프록시 단위는 private_net_relay.rs. 실제 Chrome은 scripts/probe/app6-chrome.mjs(E549)와 APP-T 보호 흐름.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { build, launchApp, freePort, waitFor, curl } from '../core/_app.mjs';

const PATH = '%LOCALAPPDATA%\\sumun\\settings.json';

test('X15·Q8: 공개 Referer로 127.0.0.1에 보낸 요청은 403·목적지 0, 줄마다 고정 안내(설정 파일·crossSiteAllow), 다른 줄에는 없음', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const hits = [];
  const server = http.createServer((req, res) => { hits.push(req.url); req.resume(); req.on('end', () => res.end('ok')); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const D = server.address().port;
  const proxy = `http://127.0.0.1:${port}`;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    assert.equal((await curl(['-x', proxy, `http://127.0.0.1:${D}/ok-200`])).code, '200', '긍정 전제: curl 그대로');
    assert.equal((await curl(['-x', proxy, '-H', 'Referer: http://evil.example/', `http://127.0.0.1:${D}/pn-a`])).code, '403');
    assert.equal((await curl(['-x', proxy, '-H', 'Sec-Fetch-Site: cross-site', `http://127.0.0.1:${D}/pn-b`])).code, '403');
    assert.deepEqual(hits, ['/ok-200'], '목적지에는 curl 1건만');
    await waitFor(async () => { const r = await app.rows(); return ['/ok-200', '/pn-a', '/pn-b'].every((m) => r.some((t) => t.includes(m))); }, 5000, '세 줄');
    const info = await app.script(`return [...document.querySelectorAll('[data-flow]')].map((li) => {
      const h = li.querySelectorAll('[data-private-net-hint]');
      return { text: li.textContent, hints: h.length, hint: h[0]?.textContent ?? null, active: h[0] ? h[0].querySelectorAll('a, button, input, [href], [onclick], [contenteditable]').length : 0 };
    });`);
    const pn = info.filter((r) => r.text.includes('/pn-'));
    assert.equal(pn.length, 2, '긍정 전제: 막힌 줄 2개');
    assert.equal(pn.every((r) => r.text.includes('private-net')), true, `줄에 private-net 표시: ${JSON.stringify(pn)}`);
    for (const r of pn) {
      assert.equal(r.hints, 1, `막힌 줄마다 안내 1개: ${r.text}`);
      assert.equal(r.hint.includes(PATH) && r.hint.includes('crossSiteAllow'), true, `안내에 설정 파일 경로와 crossSiteAllow: ${r.hint}`);
      assert.equal(r.active, 0, '안내 안에 링크·버튼 없음');
      assert.equal(r.text.includes('evil.example'), false, '출처 글자를 되비추지 않음');
    }
    assert.equal(pn[0].hint, pn[1].hint, '고정 문구');
    assert.equal(info.filter((r) => !r.text.includes('/pn-')).every((r) => r.hints === 0), true, '다른 줄에는 안내 없음');
  } finally {
    server.closeAllConnections();
    server.close();
    await app.close();
  }
});
