// [APP-5] 실제 앱(이번 빌드 sumun.exe): 원격 디버깅이 켜진 채 뜨면 상태 글자에 고정 경고(X4, Z1 — 디버그 빌드), 리바인딩 줄 안내(X20, Z15).
// 환경 변수 판정의 변형은 test/app/webview_env.rs. 외부 요청 0·웹뷰 저장소 0은 회귀 파일 app5-regression.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { build, launchApp, freePort, waitFor, curl } from '../core/_app.mjs';
import { launchDirect } from './_direct.mjs';

const WARN = '원격 디버깅이 켜져 있음';
const PATH = '%LOCALAPPDATA%\\sumun\\settings.json';

async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

test('X4·Z1: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS로 원격 디버깅을 켜고 뜬 앱은 상태 글자에 고정 경고, 중계는 계속(디버그 빌드)', async () => {
  const exe = build();
  const d = await dest();
  const app = await launchDirect(exe, { extraArgs: '--disable-features=Foo' });
  try {
    // 긍정 전제: 다른 프로그램(이 테스트)이 디버깅 포트로 창을 읽을 수 있다 — 바로 그 위험
    assert.equal(await app.ev('location.origin'), 'http://tauri.localhost', '디버깅 포트로 창에 붙음');
    await waitFor(async () => String(await app.state()).includes(WARN), 5000, `상태 글자에 "${WARN}"`);
    const s = await app.state();
    assert.equal(s.startsWith('켜짐 127.0.0.1:'), true, `켜짐은 그대로: ${s}`);
    assert.equal(s.includes(String(app.D)), false, '경고에 환경 변수 값(포트)을 되비추지 않음');
    assert.equal((await curl(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/x4-mark`])).code, '200', '중계는 계속');
  } finally {
    d.close();
    await app.close();
  }
});

test('X20·Z15: 리바인딩으로 막힌 줄마다 고정 안내 + 설정 파일 경로 글자, 링크·버튼 없음, 다른 줄에는 없음', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const d = await dest();
  const proxy = `http://127.0.0.1:${port}`;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    // lvh.me는 127.0.0.1로 풀리는 공개 이름 — 리바인딩으로 막힘(CORE-4)
    assert.equal((await curl(['-x', proxy, `http://lvh.me:${d.port}/rebind-a`])).code, '403');
    assert.equal((await curl(['-x', proxy, `http://lvh.me:${d.port}/rebind-b`])).code, '403');
    assert.equal((await curl(['-x', proxy, 'http://localhost:1/plain-502'])).code, '502');
    assert.equal((await curl(['-x', proxy, `http://127.0.0.1:${d.port}/ok-200`])).code, '200');
    await waitFor(async () => { const r = await app.rows(); return ['/rebind-a', '/rebind-b', '/plain-502', '/ok-200'].every((m) => r.some((t) => t.includes(m))); }, 5000, '네 줄');
    const info = await app.script(`return [...document.querySelectorAll('[data-flow]')].map((li) => {
      const h = li.querySelectorAll('[data-rebind-hint]');
      return { text: li.textContent, hints: h.length, hint: h[0]?.textContent ?? null, active: h[0] ? h[0].querySelectorAll('a, button, input, [href], [onclick], [contenteditable]').length : 0 };
    });`);
    const rebind = info.filter((r) => r.text.includes('/rebind-'));
    assert.equal(rebind.length, 2, '긍정 전제: 리바인딩 줄 2개');
    assert.equal(rebind.every((r) => r.text.includes('rebind')), true, '긍정 전제: 줄에 rebind 표시');
    for (const r of rebind) {
      assert.equal(r.hints, 1, `리바인딩 줄마다 안내 1개: ${r.text}`);
      assert.equal(r.hint.includes(PATH) && r.hint.includes('allow'), true, `안내에 설정 파일 경로와 allow: ${r.hint}`);
      assert.equal(r.active, 0, '안내 안에 링크·버튼 없음');
    }
    assert.equal(rebind[0].hint, rebind[1].hint, '고정 문구(줄마다 같음)');
    assert.equal(info.filter((r) => !r.text.includes('/rebind-')).every((r) => r.hints === 0), true, '다른 줄(502·200)에는 안내 없음');
    assert.equal(await app.script('return document.querySelectorAll("[data-rebind-hint]").length'), info.filter((r) => /\srebind\b/.test(r.text)).length, '안내 수 = rebind 줄 수');
  } finally {
    d.close();
    await app.close();
  }
});
