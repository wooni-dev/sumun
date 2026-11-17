// [WID-1] main 창 안 이동 차단(wid-cases WD1, 결정 WJ1 (가)) — 새 동작. 실제 앱을 직접 켜고 원격 디버깅(CDP)으로 창 스크립트·마우스를 넣는다.
// 판정: 방식마다 목적지의 요청 머리 0(연결만 열리는 것은 WJ1 (가)대로 세지 않음), 창 출처 http://tauri.localhost 그대로, page 대상 수 그대로.
// 긍정 전제: 같은 실행의 node fetch가 목적지 머리 1로 세어짐, 같은 출처 이동은 창 주소를 바꿈.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, curl, sleep, waitFor } from '../core/_app.mjs';
import { launch, counter, runNav, mainRows } from './_nav.mjs';

// 방식 이름 → 창에서 실행할 스크립트(D = 목적지 포트, R = 302로 D에 보내는 곳)
function ways(D, R) {
  const u = (p) => `http://127.0.0.1:${D}${p}`;
  const form = (method, p, submit) => `const f = document.createElement('form'); f.method = '${method}'; f.action = '${u(p)}'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.${submit}()`;
  return {
    'location.href(쿼리 비밀)': `location.href = '${u('/nav-href?secret=1')}'`,
    'location.assign': `location.assign('${u('/nav-assign')}')`,
    'location.replace': `location.replace('${u('/nav-replace')}')`,
    'a.click()': `const a = document.createElement('a'); a.href = '${u('/nav-a')}'; document.body.append(a); a.click()`,
    'a download': `const a = document.createElement('a'); a.href = '${u('/nav-download')}'; a.download = 'x.txt'; document.body.append(a); a.click()`,
    'form GET(입력값)': form('GET', '/nav-form-get', 'submit'),
    'form POST': form('POST', '/nav-form-post', 'submit'),
    'form requestSubmit': form('GET', '/nav-form-request', 'requestSubmit'),
    'meta refresh': `const m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=${u('/nav-meta')}'; document.head.append(m)`,
    '*.localhost 이름': `location.href = 'http://wid1-nav.localhost:${D}/nav-name'`,
    '대문자 스킴 HTTP://': `location.href = 'HTTP://127.0.0.1:${D}/nav-upper'`,
    '스킴 생략 //127.0.0.1:D': `location.href = '//127.0.0.1:${D}/nav-schemeless'`,
    'http:127.0.0.1:D': `location.href = 'http:127.0.0.1:${D}/nav-noslash'`,
    '주소 안 탭': `location.href = 'ht' + String.fromCharCode(9) + 'tp://127.0.0.1:${D}/nav-tab'`,
    '사용자 정보 tauri.localhost@': `location.href = 'http://tauri.localhost@127.0.0.1:${D}/nav-userinfo'`,
    'tauri.localhost.:D(끝 점)': `location.href = 'http://tauri.localhost.:${D}/nav-dot'`,
    'tauri.localhost:D(포트)': `location.href = 'http://tauri.localhost:${D}/nav-port'`,
    '302로 다른 곳': `location.href = 'http://127.0.0.1:${R}/nav-redirect'`,
  };
}

// 화면 왼쪽 위에 링크를 두고 CDP 실제 마우스로 누른다(button: left·middle, modifiers 2 = Ctrl)
async function mouseClick(m, href, button, modifiers = 0) {
  await m.ev(`(() => { const a = document.createElement('a'); a.id = 'wid1-link'; a.href = ${JSON.stringify(href)}; a.textContent = 'wid1'; a.style.position = 'fixed'; a.style.left = '0px'; a.style.top = '0px'; a.style.width = '80px'; a.style.height = '40px'; a.style.display = 'block'; a.style.zIndex = '2147483647'; a.style.background = '#fff'; document.body.append(a); return true; })()`);
  await sleep(200);
  for (const type of ['mousePressed', 'mouseReleased']) await m.send('Input.dispatchMouseEvent', { type, x: 20, y: 20, button, buttons: button === 'left' ? 1 : 4, clickCount: 1, modifiers });
  await sleep(1200);
  const origin = await m.ev('location.origin');
  if (origin !== 'http://tauri.localhost') {
    await m.send('Page.navigate', { url: 'http://tauri.localhost/index.html' });
    await sleep(1500);
  }
  await m.ev(`document.getElementById('wid1-link')?.remove(); true`);
  return origin;
}

test('WD1: main 창의 바깥 이동(스크립트·실제 마우스·주소 변형·302)이 목적지에 요청 머리를 보내지 않는다', async () => {
  const exe = build();
  const c = await counter();
  const r = await counter({ redirect: `http://127.0.0.1:${c.port}/after-redirect` });
  // 긍정 전제: 목적지가 받은 요청 머리를 센다
  await fetch(`http://127.0.0.1:${c.port}/premise`).then((x) => x.text());
  await fetch(`http://127.0.0.1:${r.port}/premise`, { redirect: 'manual' }).then((x) => x.text());
  assert.deepEqual([c.heads.length, r.heads.length], [1, 1], '긍정 전제: node fetch → 머리 1');
  const app = await launch(exe);
  try {
    const m = app.main;
    const pages0 = (await app.pages()).length;
    const leaks = [];
    const moved = [];
    for (const [k, js] of Object.entries(ways(c.port, r.port))) {
      const h0 = c.heads.length + r.heads.length;
      const origin = await runNav(m, js);
      const got = [...c.heads, ...r.heads].length - h0;
      if (got) leaks.push(`${k}: 머리 ${got}`);
      if (origin !== 'http://tauri.localhost') moved.push(`${k}: ${origin}`);
    }
    for (const [k, button, mod] of [['실제 마우스 클릭', 'left', 0], ['Ctrl 클릭', 'left', 2], ['가운데 클릭', 'middle', 0]]) {
      const h0 = c.heads.length;
      const origin = await mouseClick(m, `http://127.0.0.1:${c.port}/nav-mouse-${button}-${mod}`, button, mod);
      if (c.heads.length - h0) leaks.push(`${k}: 머리 ${c.heads.length - h0}`);
      if (origin !== 'http://tauri.localhost') moved.push(`${k}: ${origin}`);
    }
    assert.deepEqual(leaks, [], `요청 머리가 닿은 방식 (머리: ${JSON.stringify([...c.heads.slice(1), ...r.heads.slice(1)])})`);
    assert.deepEqual(moved, [], '창이 바깥 출처로 바뀐 방식');
    assert.equal((await app.pages()).length, pages0, 'page 대상 수 그대로');
    // 긍정 전제: 같은 출처 이동은 된다(차단이 모든 이동을 막아 통과한 것이 아님)
    await m.ev(`(() => { setTimeout(() => { location.href = 'http://tauri.localhost/index.html?own=1' }, 0); return 'ok'; })()`);
    await waitFor(async () => (await m.ev('location.search')) === '?own=1', 10000, '같은 출처 이동');
    // 긍정 전제: 실제 마우스 클릭이 링크에 닿는다(같은 출처 링크면 이동)
    await waitFor(async () => String((await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')) ?? '').includes('켜짐'), 10000, '이동 뒤 화면');
    await mouseClick(m, 'http://tauri.localhost/index.html?mouse=1', 'left');
    await waitFor(async () => (await m.ev('location.search')) === '?mouse=1', 10000, '실제 마우스 클릭으로 같은 출처 이동');
  } finally {
    try { await app.close(); } finally { await c.close(); await r.close(); }
  }
});

test('WD1 프록시: main 웹뷰가 sumun을 프록시로 써도 바깥 이동의 머리 0, 그 sumun 기록에 목적지 줄 0', async () => {
  const exe = build();
  const c = await counter();
  await fetch(`http://127.0.0.1:${c.port}/premise`).then((x) => x.text());
  assert.equal(c.heads.length, 1, '긍정 전제: node fetch → 머리 1');
  const a = await launch(exe);
  let b = null;
  try {
    b = await launch(exe, { extraArgs: `--proxy-server=http://127.0.0.1:${a.port} --proxy-bypass-list=<-loopback>` });
    // 긍정 전제: A를 거친 curl은 A 기록에 남는다
    assert.equal((await curl(['-x', `http://127.0.0.1:${a.port}`, `http://127.0.0.1:${c.port}/premise-proxy`])).code, '200');
    await waitFor(async () => (await mainRows(a.main)).some((t) => t.includes('/premise-proxy')), 5000, '긍정 전제: A 기록에 curl 줄');
    const h0 = c.heads.length;
    const all = ways(c.port, c.port);
    for (const k of ['location.href(쿼리 비밀)', 'a.click()', 'form GET(입력값)', 'meta refresh']) await runNav(b.main, all[k]);
    await sleep(500);
    assert.deepEqual(c.heads.slice(h0), [], '목적지 머리 0');
    assert.deepEqual((await mainRows(a.main)).filter((t) => t.includes('/nav-')), [], 'A 기록에 이동 줄 0');
  } finally {
    try { if (b) await b.close(); } finally { try { await a.close(); } finally { await c.close(); } }
  }
});
