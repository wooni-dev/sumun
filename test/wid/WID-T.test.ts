// [WID-T] WID 큰 단위 테스트: 이번 빌드 앱을 드라이버 없이 직접 켜고(원격 디버깅으로 main·위젯 두 창을 다룸)
// APP-T의 흐름 행동(평문 POST·CONNECT·기록 멈춤·상세·호스트 필터)을 같은 실행에서 다시 한 뒤(O42),
// 위젯(줄·건수·쿼리 숨김·멈춤), 창 이동 차단, 위젯 권한, 표식·숨은 문자 위젯 줄, main 닫기 = 숨김을 이어 붙인다.
// 사례: docs/ai/wid-cases.md WD1·WD3·WD6·WD11·WD12·WD15·WD17·WD18·WD22, 결정 WJ1·WJ2·WJ5·WJ6·WJ12. 대기 파일 P는 마지막 작은 단위 WID-4가 만든다.
// 창 계약(바꿀 땐 WID 보고서 결정 항목): 위젯 화면 = ui/widget.html(창 제목 "sumun 위젯"), main 창 제목 "sumun".
//   위젯 줄 [data-widget-flow](메서드·호스트·상태), 건수 [data-widget-count](켠 뒤 기록한 총수), 멈춤 button[data-action="pause"].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, build, freePort, waitFor, curl, sleep, connectResult } from '../core/_app.mjs';

const P = 'ui/widget.js';
const WAIT = { todo: !existsSync(path.join(ROOT, P)) && `대기: ${P}` };
const x = (port) => `http://127.0.0.1:${port}`;

// 프로세스의 보이는 최상위 창 제목 목록. close를 주면 그 제목의 창에 WM_CLOSE(닫기 버튼과 같음)
// 출력은 UTF-8로 — 그대로 두면 한글 제목("sumun 위젯")이 깨진다(WID-3 테스트 수정(사용자 허용), test/wid/_win.mjs와 같은 결함)
const PS = `param([int]$ProcId, [string]$Close = '')
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class WidT {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<IntPtr> Of(uint want) { var r = new List<IntPtr>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want && IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero); return r; }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$out = @()
foreach ($h in [WidT]::Of([uint32]$ProcId)) {
  $sb = New-Object System.Text.StringBuilder 256; [void][WidT]::GetWindowText($h, $sb, 256); $t = $sb.ToString()
  if ($Close -ne '' -and $t -eq $Close) { [void][WidT]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
  $out += $t
}
ConvertTo-Json -Compress -InputObject @($out)`;
function windows(dir, pid, close = '') {
  const f = path.join(dir, '..', `${path.basename(dir)}-win.ps1`);
  writeFileSync(f, `\uFEFF${PS}`, 'utf8');
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, '-ProcId', String(pid), ...(close ? ['-Close', close] : [])], { encoding: 'utf8' });
    try { return JSON.parse(r.stdout.trim() || '[]'); } catch { return []; }
  } finally {
    rmSync(f, { force: true });
  }
}

// CDP 대상 하나에 붙어 식을 계산한다(예외면 '예외: …')
async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  // 이동 중인 페이지에서는 답이 늦거나 오지 않을 수 있다 — 10초 뒤 '시간 초과'
  const ev = (expression) => new Promise((r) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); r('시간 초과'); }, 10000);
    pending.set(id, (j) => { clearTimeout(t); r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? ''}` : j.result?.result?.value); });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  return { ev, close: () => { try { ws.close(); } catch {} } };
}

// 앱을 직접 켠다: 원격 디버깅 포트 D, 임시 웹뷰 폴더. main·위젯 page 대상을 URL로 구별한다
async function launch(exe) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid-t-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const attached = [];
  const app = {
    port, D, dir, pid: child.pid, pages,
    alive: () => spawnSync('tasklist.exe', ['/FI', `PID eq ${child.pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(child.pid)),
    async page(kind, ms = 20000) {
      const t = await waitFor(async () => (await pages()).find((p) => (kind === 'widget' ? p.url.includes('/widget.html') : p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html'))), ms, `${kind} 창(page 대상)`);
      const a = await attach(t);
      attached.push(a);
      return a;
    },
    windows: (close) => windows(dir, child.pid, close),
    async close() {
      for (const a of attached) a.close();
      kill(false);
      await sleep(3000);
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
  return app;
}

// 목적지: http 서버(경로마다 응답), 받은 요청을 남긴다
async function dest() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push(req.url);
      if (req.url === '/detail-mark') return res.end('body-mark-wid-t');
      res.end(`dest:${req.url}`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

// 원시 TCP 목적지: 연결 수와 요청 머리(첫 줄)를 따로 센다(WD1 — 연결만 열리는 경우가 있다)
async function counter() {
  const heads = [];
  let conns = 0;
  const socks = new Set();
  const server = net.createServer((k) => {
    conns++;
    socks.add(k);
    k.on('close', () => socks.delete(k));
    let buf = '';
    k.on('data', (d) => {
      buf += d.toString('latin1');
      const i = buf.indexOf('\r\n');
      if (i >= 0 && !k.done) { k.done = true; heads.push(buf.slice(0, i)); k.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'); }
    });
    k.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // 닫을 때 웹뷰가 열어 둔 빈 연결도 끊는다(그대로 두면 server.close가 약 2분 기다린다)
  return { port: server.address().port, heads, conns: () => conns, close: () => new Promise((r) => { for (const k of socks) k.destroy(); server.close(r); }) };
}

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

const rowsOf = (w, sel) => w.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent)`);
const mainRows = (m) => rowsOf(m, '[data-flow]');
const widgetRows = (w) => rowsOf(w, '[data-widget-flow]');
const count = async (w) => { const t = await w.ev('document.querySelector("[data-widget-count]")?.textContent ?? null'); const n = String(t ?? '').replace(/[^0-9]/g, ''); return n ? Number(n) : null; };
const state = (m) => m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? null');
const click = (w, sel) => w.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
const pick = (m, needle) => m.ev(`(() => { const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)})); if (!e) return false; e.click(); return true; })()`);
const filterHost = (m, v) => m.ev(`(() => { const i = document.querySelector('input[data-filter="host"]'); const b = document.querySelector('button[data-action="filter"]'); if (!i || !b) return false; i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); b.click(); return true; })()`);
const invoke = (w, cmd, args = {}) => w.ev(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => 'ok:' + JSON.stringify(v), (e) => 'err:' + String(e))`);

test('WID 흐름: APP-T 행동을 다시 한 뒤 위젯에 줄·건수(쿼리 숨김), 위젯에서 멈춤 → main·위젯 그대로, 재개 → +1', WAIT, async () => {
  const exe = build();
  const d = await dest();
  const app = await launch(exe);
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main [data-proxy-state] 켜짐');
    const w = await app.page('widget');
    // ① 평문 POST(APP-T·CORE-T) — 쿼리에 표식
    const post = await curl(['-x', x(app.port), '-H', 'Cookie: sid=wid-t', '--data-binary', 'hello-sumun', `http://127.0.0.1:${d.port}/submit?token=WIDTMARK`]);
    assert.equal(post.code, '200', `평문 POST ${post.code}`);
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('POST') && t.includes('/submit?token=WIDTMARK') && t.includes('200')), 5000, 'main 평문 줄(쿼리까지)');
    // ② CONNECT
    assert.equal((await curl(['-x', x(app.port), '-p', `http://127.0.0.1:${d.port}/through-tunnel`])).code, '200', 'CONNECT');
    await waitFor(async () => (await mainRows(m)).some((t) => t.startsWith('CONNECT') && t.includes(`127.0.0.1:${d.port}`)), 5000, 'main CONNECT 줄');
    // ③ main 버튼으로 기록 멈춤 → 줄 그대로 → 재개
    assert.equal(await click(m, 'button[data-action="pause"]'), true, 'main 멈춤 버튼');
    await waitFor(async () => String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '기록 멈춤');
    const n0 = (await mainRows(m)).length;
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/paused`])).code, '200', '멈춘 동안 중계');
    await sleep(1000);
    assert.equal((await mainRows(m)).length, n0, '멈춘 동안 줄 그대로');
    assert.equal(await click(m, 'button[data-action="pause"]'), true);
    await waitFor(async () => !String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '재개');
    // ④ 상세
    assert.equal((await curl(['-x', x(app.port), '-H', 'X-Mark: wid-t', `http://127.0.0.1:${d.port}/detail-mark`])).code, '200');
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('/detail-mark')), 5000, '/detail-mark 줄');
    assert.equal(await pick(m, '/detail-mark'), true, '줄을 고름');
    await waitFor(async () => { const t = await m.ev('document.querySelector("[data-detail]")?.textContent ?? null'); return t?.includes('X-Mark') && t.includes('wid-t') && t.includes('body-mark-wid-t'); }, 5000, '상세에 X-Mark와 본문');
    // ⑤ 호스트 필터
    assert.equal((await curl(['-x', x(app.port), `http://localhost:${d.port}/only-local`])).code, '200');
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('/only-local')), 5000, '/only-local 줄');
    assert.equal(await filterHost(m, 'localhost'), true, '호스트 필터');
    await waitFor(async () => { const r = await mainRows(m); return r.length > 0 && r.every((t) => t.includes('localhost')); }, 5000, '필터 localhost → localhost 줄만');
    assert.equal(await filterHost(m, ''), true);
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('/submit')), 5000, '빈 필터 → 전부');

    // 위젯(WD18·WJ5): 건수 = 켠 뒤 기록한 총수(멈춘 동안 0) = main 줄 수(지운 줄 없음)
    const total = (await mainRows(m)).length;
    await waitFor(async () => (await count(w)) === total, 3000, `위젯 건수 ${total}(main 줄 수와 같음)`);
    // 위젯 줄(WD15·WJ2): 메서드·호스트·상태, 쿼리·경로 숨김
    const wr = await waitFor(async () => { const r = await widgetRows(w); return r.some((t) => t.includes('POST') && t.includes(`127.0.0.1:${d.port}`) && t.includes('200')) ? r : null; }, 3000, '위젯에 POST 호스트 200 줄');
    assert.equal(wr.join('\n').includes('WIDTMARK'), false, `위젯에 쿼리 표식 없음: ${JSON.stringify(wr)}`);
    assert.equal(wr.join('\n').includes('/submit'), false, '위젯에 경로 없음');

    // 위젯에서 멈춤(WD17): main 상태도 멈춤, curl → main 줄·위젯 건수 그대로, 재개 → +1
    assert.equal(await click(w, 'button[data-action="pause"]'), true, '위젯 멈춤 버튼');
    await waitFor(async () => String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '위젯 멈춤 → main 기록 멈춤');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/widget-paused`])).code, '200', '멈춘 동안 중계');
    await sleep(1000);
    assert.equal((await mainRows(m)).length, total, '멈춘 동안 main 줄 그대로');
    assert.equal(await count(w), total, '멈춘 동안 위젯 건수 그대로');
    assert.equal(await click(w, 'button[data-action="pause"]'), true);
    await waitFor(async () => !String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '위젯 재개 → main 재개');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/after-resume`])).code, '200');
    await waitFor(async () => (await count(w)) === total + 1 && (await mainRows(m)).length === total + 1, 3000, '재개 뒤 위젯 건수·main 줄 +1');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('WID 보호: main·위젯 창의 바깥 이동은 목적지에 요청 0, 위젯은 상세 명령 거부', WAIT, async () => {
  const exe = build();
  const c = await counter();
  const app = await launch(exe);
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main 켜짐');
    // 긍정 전제: 같은 실행에서 node fetch → 목적지 요청 머리 1
    await fetch(`${x(c.port)}/premise`).then((r) => r.text()).catch(() => {});
    await waitFor(async () => c.heads.some((h) => h.startsWith('GET /premise')), 3000, '긍정 전제: 목적지가 요청 머리를 셈');
    // 바깥 이동(WD1·WD3·WJ1): location·a.click·form GET — 주소의 비밀·폼 값이 나가면 안 된다. main 먼저, 그다음 위젯
    const tries = (who) => [
      `location.href = '${x(c.port)}/nav-${who}-href?secret=1'`,
      `(() => { const a = document.createElement('a'); a.href = '${x(c.port)}/nav-${who}-a'; document.body.append(a); a.click(); })()`,
      `(() => { const f = document.createElement('form'); f.method = 'get'; f.action = '${x(c.port)}/nav-${who}-form'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.submit(); })()`,
    ];
    for (const t of tries('main')) { await m.ev(t); await sleep(700); }
    await sleep(1500);
    assert.deepEqual(c.heads.filter((h) => h.includes('/nav-main')), [], `main 바깥 이동의 요청 머리 0: ${JSON.stringify(c.heads)}`);
    assert.equal(await m.ev('location.origin'), 'http://tauri.localhost', 'main은 자기 화면에 남음');
    const w = await app.page('widget');
    for (const t of tries('widget')) { await w.ev(t); await sleep(700); }
    await sleep(1500);
    assert.deepEqual(c.heads.filter((h) => h.includes('/nav-widget')), [], `위젯 바깥 이동의 요청 머리 0: ${JSON.stringify(c.heads)}`);
    assert.equal(String(await w.ev('location.href')).includes('/widget.html'), true, '위젯은 자기 화면에 남음');
    // 위젯 권한(WD6·WJ12): 상세 명령은 거부, 허용 명령은 성공(긍정 전제). main은 상세 성공
    assert.match(String(await invoke(w, 'proxy_state')), /^ok:/, '위젯 proxy_state 허용');
    assert.match(String(await invoke(w, 'flow_detail', { id: 1 })), /^err:/, '위젯 flow_detail 거부');
    assert.doesNotMatch(String(await invoke(m, 'flow_detail', { id: 1 })), /not allowed/, 'main flow_detail은 허용(긍정 전제)');
  } finally {
    try { await c.close(); } finally { await app.close(); }
  }
});

test('WID 표시·닫기: 위젯 줄의 표식은 실행되지 않고 숨은 문자는 표시로, main 닫기 = 숨김(프록시·위젯 그대로)', WAIT, async () => {
  const exe = build();
  const d = await dest();
  const app = await launch(exe);
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main 켜짐');
    const w = await app.page('widget');
    // 표식 호스트(WD11): CONNECT 대상에 실행되면 멈춤을 켜는 글자
    const EVIL = `<svg/onload=window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})>`;
    await raw(app.port, Buffer.from(`CONNECT ${EVIL}:443 HTTP/1.1\r\nHost: x\r\n\r\n`, 'latin1'));
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('<svg')), 5000, '긍정 전제: main에 표식 줄');
    await waitFor(async () => (await widgetRows(w)).some((t) => t.includes('<svg')), 3000, '위젯에 표식 글자 그대로');
    await sleep(500);
    // 위젯 문서에는 화면 자신의 스크립트 요소(widget.html)가 있으므로 문서 전체가 아니라: 기록 글자가 들어가는 본문 안 실행 요소 0,
    // 문서 전체 이벤트 속성 0, 문서의 스크립트는 같은 출처 파일뿐(WID-4 테스트 수정(사용자 허용) — WID 보고서 결정 항목, O61)
    const ex = JSON.parse(await w.ev(`JSON.stringify({
      inBody: document.querySelector('[data-widget-body]')?.querySelectorAll('img,svg,script,iframe,a[href],[onload],[onerror]').length ?? -1,
      handlers: document.querySelectorAll('[onload],[onerror]').length,
      scripts: [...document.scripts].map((s) => s.getAttribute('src')) })`));
    assert.equal(ex.inBody, 0, `위젯 본문에 실행 요소 0: ${JSON.stringify(ex)}`);
    assert.equal(ex.handlers, 0, '위젯 문서에 이벤트 속성 0');
    assert.deepEqual(ex.scripts.filter((s) => !['text.js', 'widget-frame.js', 'widget.js'].includes(s)), [], `위젯 문서의 스크립트는 같은 출처 파일뿐: ${JSON.stringify(ex.scripts)}`);
    assert.match(String(await invoke(m, 'paused')), /^ok:false/, '표식이 실행되지 않음(멈춤 false 그대로)');
    // 숨은 문자(WD12): 호스트의 U+202E는 위젯에서도 ⟨U+202E⟩
    await raw(app.port, Buffer.from(`CONNECT a\u202Egnp.exe:443 HTTP/1.1\r\nHost: x\r\n\r\n`, 'utf8'));
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('gnp.exe')), 5000, '긍정 전제: main에 U+202E 줄');
    const line = await waitFor(async () => (await widgetRows(w)).find((t) => t.includes('gnp.exe')), 3000, '위젯에 U+202E 줄');
    assert.equal(line.includes('⟨U+202E⟩'), true, `위젯 줄에 보이는 표시: ${JSON.stringify(line)}`);
    assert.equal(line.includes('\u202E'), false, '위젯 줄 글자에 U+202E 그대로 없음');

    // main 닫기(WD22·WJ6 (나)): 숨김 — 프로세스·프록시·위젯 그대로, 기록도 계속
    assert.equal(app.windows().includes('sumun'), true, `긍정 전제: main 창이 보임 ${JSON.stringify(app.windows())}`);
    const before = await count(w);
    app.windows('sumun');
    await waitFor(async () => !app.windows().includes('sumun'), 5000, 'main 창이 보이지 않음');
    await sleep(2000);
    assert.equal(app.alive(), true, '프로세스 그대로');
    assert.equal(await connectResult('127.0.0.1', app.port), 'connected', '프록시 포트 그대로');
    assert.equal(app.windows().includes('sumun 위젯'), true, `위젯 창 그대로: ${JSON.stringify(app.windows())}`);
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/after-close`])).code, '200', '닫은 뒤에도 중계');
    await waitFor(async () => (await count(w)) === before + 1, 3000, '닫은 뒤에도 기록(위젯 건수 +1)');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});
