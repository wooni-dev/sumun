// [WID-4] 위젯 표시 — 실제 앱을 직접 켜고(원격 디버깅·임시 웹뷰 폴더) CDP로 main·위젯 화면을 읽는다 — 새 동작
// 사례: docs/ai/wid-cases.md WD11·WD12·WD13·WD14·WD15·WD16·WD17(위젯 쪽)·WD21(위젯 쪽), WE1, 결정 WJ2·WJ5·WJ11, wid3-cases WK13,
//   계획 결정 W4a~W4c(progress.md "[WID-4] 계획"). 실제 마우스·키 입력은 보내지 않는다(실제 클릭은 실측 E599).
// 위젯 계약: 줄 li[data-widget-flow] 안 [data-part="method"|"host"|"result"], 호스트 칸 안쪽 span, 잘리면 호스트 칸에 data-cut,
//   경고 [data-widget-warn], 국제 이름 [data-widget-idn], 줄 목록 [data-widget-rows], 건수 [data-widget-count], 멈춤 button[data-action="pause"].
// 대상 이름은 .test(예약 TLD)로 — 바깥 사이트에 연결하지 않게. 숨은 문자는 String.fromCodePoint로 만든다.
// WD21은 시간 대신 결정적 대리 지표(위젯 본문 변경 콜백 수)로 본다(O43).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, curl, sleep, connectResult } from '../core/_app.mjs';
import { attach } from './_nav.mjs';

const x = (port) => `http://127.0.0.1:${port}`;
const cp = (...c) => String.fromCodePoint(...c);
const RLO = cp(0x202e);
const LS = cp(0x2028);
const HF = cp(0x3164);
const CYR_A = cp(0x430);
const ZWJ = cp(0x200d);
const FAMILY = cp(0x1f468) + ZWJ + cp(0x1f469) + ZWJ + cp(0x1f467);
const HANGUK = cp(0xd55c, 0xad6d);
const label = (p) => (p ? '기록 다시 시작' : '기록 멈춤');

// 앱을 직접 켠다: main·위젯 page 대상을 URL로 구별해 붙는다
async function launch(exe) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid4-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const attached = [];
  const app = {
    port,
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
  try {
    const both = await waitFor(async () => {
      const p = await pages();
      const w = p.find((t) => t.url.startsWith('http://tauri.localhost/widget.html'));
      const m = p.find((t) => t.url.startsWith('http://tauri.localhost/') && t !== w);
      return w && m ? { m, w } : null;
    }, 30000, 'main·위젯 page 대상 2개');
    app.m = await attach(both.m);
    app.w = await attach(both.w);
    attached.push(app.m, app.w);
    await waitFor(async () => String((await app.m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')) ?? '').includes('켜짐'), 20000, 'main 켜짐');
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
}

async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

// 프록시에 날 바이트를 보내고 응답 글자를 돌려준다(5초 뒤 끊음)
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
const connect = (port, target) => raw(port, Buffer.from(`CONNECT ${target} HTTP/1.1\r\nHost: x\r\n\r\n`, 'utf8'));

const rowsOf = (a, sel) => a.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent)`);
const mainRows = (app) => rowsOf(app.m, '[data-flow]');
const widgetRows = (app) => rowsOf(app.w, '[data-widget-flow]');
const count = async (app) => { const t = await app.w.ev('document.querySelector("[data-widget-count]")?.textContent ?? null'); const n = String(t ?? '').replace(/[^0-9]/g, ''); return n ? Number(n) : null; };
const btn = (a) => a.ev('document.querySelector(\'button[data-action="pause"]\')?.textContent ?? null');
const click = (a) => a.ev('(() => { const e = document.querySelector(\'button[data-action="pause"]\'); if (!e) return false; e.click(); return true; })()');
const state = (app) => app.m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? null');
const corePaused = async (app) => { const r = await app.m.ev('window.__TAURI_INTERNALS__.invoke("paused").then((v) => v, (e) => "err:" + e)'); return r; };

// 위젯 줄 하나(needle을 품은)의 모양: 각 칸 사각형, 호스트 글자 위치, data-cut, 경고·IDN
function rowInfo(app, needle) {
  return app.w.ev(`(() => {
    const li = [...document.querySelectorAll('[data-widget-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)}));
    if (!li) return null;
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
    const host = li.querySelector('[data-part="host"]');
    const inner = host?.querySelector('span') ?? host;
    const tn = [];
    const walk = (n) => { if (n.nodeType === 3) tn.push(n); else for (const c of n.childNodes) walk(c); };
    if (inner) walk(inner);
    const text = tn.map((t) => t.data).join('');
    // 글자 범위의 화면 사각형(호스트 칸 안쪽 글자 기준)
    const rangeOf = (from, to) => {
      let acc = 0; const rg = document.createRange(); let set = 0;
      for (const t of tn) {
        const a = acc, b = acc + t.data.length;
        if (!(set & 1) && from >= a && from <= b) { rg.setStart(t, from - a); set |= 1; }
        if (!(set & 2) && to >= a && to <= b) { rg.setEnd(t, to - a); set |= 2; }
        acc = b;
      }
      return set === 3 ? box(rg) : null;
    };
    const xs = [];
    for (let i = 0; i < text.length; i++) xs.push(rangeOf(i, i + 1)?.left ?? null);
    return {
      text: li.textContent, hostText: text, row: box(li), host: box(host), method: box(li.querySelector('[data-part="method"]')),
      result: box(li.querySelector('[data-part="result"]')), cut: host?.hasAttribute('data-cut') ?? null,
      warn: li.querySelector('[data-widget-warn]')?.textContent ?? null, idn: li.querySelector('[data-widget-idn]') != null,
      width: document.documentElement.clientWidth, xs,
    };
  })()`);
}

// 호스트 칸 안 글자 needle의 화면 사각형
function rangeIn(app, rowNeedle, part) {
  return app.w.ev(`(() => {
    const li = [...document.querySelectorAll('[data-widget-flow]')].find((r) => r.textContent.includes(${JSON.stringify(rowNeedle)}));
    const host = li?.querySelector('[data-part="host"]');
    if (!host) return null;
    const tn = [];
    const walk = (n) => { if (n.nodeType === 3) tn.push(n); else for (const c of n.childNodes) walk(c); };
    walk(host);
    let acc = 0; const text = tn.map((t) => t.data).join('');
    const from = text.lastIndexOf(${JSON.stringify(part)});
    if (from < 0) return null;
    const to = from + ${JSON.stringify(part)}.length;
    const rg = document.createRange(); let set = 0;
    for (const t of tn) {
      const a = acc, b = acc + t.data.length;
      if (!(set & 1) && from >= a && from <= b) { rg.setStart(t, from - a); set |= 1; }
      if (!(set & 2) && to >= a && to <= b) { rg.setEnd(t, to - a); set |= 2; }
      acc = b;
    }
    const r = rg.getBoundingClientRect();
    return { left: r.left, right: r.right };
  })()`);
}

test('WID-4 글자: 표식은 실행되지 않고(WD11), 숨은 문자는 표시·한 줄(WD12), 긴 호스트는 끝이 보임(WD13), 동형 경고·한글·이모지(WD14·WE1)', async () => {
  const exe = build();
  const app = await launch(exe);
  try {
    // WD11: 표식 CONNECT 대상 셋 — 실행되면 전역 표식을 남기거나 멈춤을 켠다
    const EVIL = [
      `<img/src=x/onerror=window.__wid4x=1>`,
      `"><svg/onload=window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})>`,
      `</li><script>window.__wid4x=3</script>`,
    ];
    const LONG = `accounts.google.com.${'a'.repeat(40)}.${'b'.repeat(40)}.evil-example.test`;
    const HIDDEN = `a${RLO}gnp.exe${LS}x${HF}.test`;
    // 표식 셋을 하나씩 보내고 main(긍정 전제 — 코어가 기록함)·위젯에 보일 때까지 기다린다.
    // .test 이름의 CONNECT는 DNS 확인으로 늦게 기록될 수 있어 main은 넉넉히 기다린다
    for (const e of EVIL) {
      await connect(app.port, `${e}:443`);
      await waitFor(async () => (await mainRows(app)).some((t) => t.includes(e)), 10000, `긍정 전제: main에 표식 줄 ${e}`);
      await waitFor(async () => (await widgetRows(app)).some((t) => t.includes(e)), 3000, `위젯에 표식 글자 그대로: ${e}`);
    }
    await sleep(500);
    const exec = JSON.parse(await app.w.ev(`JSON.stringify({
      inBody: document.querySelector('[data-widget-body]')?.querySelectorAll('img,svg,script,iframe,object,embed,a[href]').length ?? -1,
      handlers: document.querySelectorAll('[onload],[onerror],[onclick],[onmouseover]').length,
      scripts: [...document.scripts].map((s) => s.getAttribute('src')),
      mark: window.__wid4x ?? null })`));
    assert.equal(exec.inBody, 0, `위젯 본문에 실행 요소 0: ${JSON.stringify(exec)}`);
    assert.equal(exec.handlers, 0, '이벤트 속성 0');
    assert.deepEqual(exec.scripts.filter((s) => !['text.js', 'widget-frame.js', 'widget.js'].includes(s)), [], `위젯 문서의 스크립트는 같은 출처 파일 셋뿐: ${JSON.stringify(exec.scripts)}`);
    assert.equal(exec.mark, null, '전역 표식 없음');
    assert.equal(await corePaused(app), false, '표식이 실행되지 않음(멈춤 false 그대로)');

    // 표시 줄 여덟(위젯 최근 8줄과 같은 수)을 이번에 처음 보내고, 여덟 줄이 모두 위젯에 보일 때까지 기다린다
    // (같은 글자의 옛 줄이 없어야 기다림이 이번 줄을 본다 — 이름 확인이 늦어도 20초까지)
    const SHOW = [HIDDEN, LONG, 'short.test', 'xn--pple-43d.test', `${CYR_A}pple.test`, 'apple.test', 'xn--3e0b707e.test', `${FAMILY}.test`];
    await Promise.all(SHOW.map((t) => connect(app.port, `${t}:443`)));
    await waitFor(async () => {
      const r = await widgetRows(app);
      return ['gnp.exe', 'evil-example', 'short.test', `${HANGUK}.test`, FAMILY].every((m) => r.some((t) => t.includes(m)))
        && r.filter((t) => t.includes(`${CYR_A}pple.test`)).length === 2 && r.some((t) => t.includes('apple.test') && !t.includes(CYR_A));
    }, 20000, '위젯에 표시 줄 여덟');

    // WD12: 숨은 문자 → 표시, 원래 글자 없음, x좌표 계속 늘어남, 결과 칸이 호스트 오른쪽, 줄 높이 = 한 줄
    const h = await rowInfo(app, 'gnp.exe');
    assert.ok(h, '위젯에 숨은 문자 줄');
    for (const m of ['⟨U+202E⟩', '⟨U+2028⟩', '⟨U+3164⟩']) assert.equal(h.text.includes(m), true, `표시 ${m}: ${JSON.stringify(h.text)}`);
    for (const c of [RLO, LS, HF]) assert.equal(h.text.includes(c), false, `원래 글자 U+${c.codePointAt(0).toString(16)} 없음`);
    const back = h.xs.map((v, i) => (i > 0 && !(v > h.xs[i - 1]) ? i : -1)).filter((i) => i >= 0);
    assert.deepEqual(back, [], `호스트 글자 x좌표가 계속 늘어남(거꾸로 간 자리): ${JSON.stringify(h.xs)}`);
    assert.ok(h.result && h.host && h.result.left >= h.host.right - 1, `결과 칸이 호스트 오른쪽: ${JSON.stringify({ host: h.host, result: h.result })}`);
    const plain = await rowInfo(app, 'apple.test');
    assert.ok(plain, '긍정 전제: 평범한 줄');
    assert.ok(Math.abs(h.row.height - plain.row.height) <= 1, `줄 높이 = 한 줄(${h.row.height} vs ${plain.row.height})`);

    // WD13·WJ11: 긴 호스트 — 끝 두 꼬리표가 위젯 너비·호스트 칸 안에 보이고, 앞은 잘림(data-cut)
    const L = await rowInfo(app, 'evil-example');
    assert.ok(L, '위젯에 긴 호스트 줄');
    assert.equal(L.cut, true, '긴 호스트는 data-cut');
    const end = await rangeIn(app, 'evil-example', 'evil-example.test');
    assert.ok(end && end.left >= L.host.left - 0.5 && end.right <= Math.min(L.host.right, L.width) + 0.5, `끝 두 꼬리표가 보임: ${JSON.stringify({ end, host: L.host, width: L.width })}`);
    const start = await rangeIn(app, 'evil-example', 'accounts');
    assert.ok(start && start.right <= L.host.left + 0.5, `긍정 전제: 앞부분(accounts)은 잘려 보이지 않음: ${JSON.stringify({ start, host: L.host })}`);
    assert.ok(L.result && L.result.right <= L.width + 0.5 && L.result.left >= L.host.right - 1, `결과 칸이 보임: ${JSON.stringify(L.result)}`);
    const S = await rowInfo(app, 'short.test');
    assert.equal(S?.cut, false, '짧은 호스트는 잘림 표시 없음');
    const whole = await rangeIn(app, 'short.test', 'short.test:443');
    assert.ok(whole && whole.left >= S.host.left - 0.5 && whole.right <= S.host.right + 0.5, `짧은 호스트 전체가 보임: ${JSON.stringify({ whole, host: S.host })}`);

    // WD14·WE1·W4a: 동형 경고, apple·한글·이모지 경고 없음
    const puny = await rowInfo(app, 'pple.test');
    const rows = await app.w.ev(`[...document.querySelectorAll('[data-widget-flow]')].map((li) => ({ t: li.textContent, warn: li.querySelector('[data-widget-warn]')?.textContent ?? null, idn: li.querySelector('[data-widget-idn]') != null }))`);
    const of = (pred) => rows.filter((r) => pred(r.t));
    const mixed = of((t) => t.includes(`${CYR_A}pple.test`));
    assert.ok(puny && mixed.length >= 2, `섞인 이름 줄 둘(xn--·유니코드): ${JSON.stringify(rows)}`);
    for (const r of mixed) assert.match(String(r.warn), /섞인 문자/, `섞인 문자 경고: ${JSON.stringify(r)}`);
    const apple = of((t) => t.includes('apple.test') && !t.includes(CYR_A));
    assert.ok(apple.length >= 1 && apple.every((r) => r.warn == null && !r.idn), `apple.test 경고·IDN 없음: ${JSON.stringify(apple)}`);
    const ko = of((t) => t.includes(`${HANGUK}.test`));
    assert.ok(ko.length >= 1 && ko.every((r) => r.warn == null && r.idn), `한국.test는 유니코드로·경고 없음·IDN: ${JSON.stringify(rows)}`);
    const em = of((t) => t.includes(FAMILY));
    assert.ok(em.length >= 1 && em.every((r) => r.warn == null && !r.t.includes('⟨U+200D⟩')), `이모지 ZWJ 그대로·경고 없음: ${JSON.stringify(em)}`);
  } finally {
    await app.close();
  }
});

test('WID-4 쿼리·쌓임·갱신: 위젯에 쿼리·경로·비밀번호 0(WD15·WK13), 2,000건 뒤 줄 ≤ 8·힙 +20MiB 이하(WD16), 갱신 초당 3번 이하(WD21)', async () => {
  const exe = build();
  const d = await dest();
  const app = await launch(exe);
  try {
    // WD15: curl(사용자 정보는 curl이 Authorization으로 바꿈)과 날 요청(사용자 정보가 URL에 그대로)
    const r = await curl(['-x', x(app.port), `http://wd4user:wd4pass@127.0.0.1:${d.port}/secret-path?token=WD4MARK#frag`]);
    assert.equal(r.code, '200', `curl ${r.code}`);
    await raw(app.port, Buffer.from(`GET http://wd4user:wd4pass@127.0.0.1:${d.port}/secret-raw?token=WD4MARK HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\nConnection: close\r\n\r\n`, 'latin1'));
    await waitFor(async () => (await mainRows(app)).filter((t) => t.includes('WD4MARK')).length >= 1, 5000, '긍정 전제: main에는 쿼리까지 보임');
    await waitFor(async () => (await widgetRows(app)).some((t) => t.includes(`127.0.0.1:${d.port}`)), 3000, '긍정 전제: 위젯에 호스트');
    await sleep(800);
    const html = String(await app.w.ev('document.documentElement.outerHTML'));
    for (const no of ['WD4MARK', 'secret-path', 'secret-raw', 'wd4pass', 'wd4user', Buffer.from('wd4user:wd4pass').toString('base64')]) assert.equal(html.includes(no), false, `위젯 DOM 글자·속성에 ${no} 없음`);

    // WD16·WD21: 기준선(GC 뒤 힙), 위젯 본문 변경 콜백 세기
    await waitFor(async () => (await count(app)) === (await mainRows(app)).length, 3000, '시작 건수 = main 줄 수');
    const c0 = await count(app);
    await app.w.send('HeapProfiler.collectGarbage');
    const heap0 = (await app.w.send('Runtime.getHeapUsage')).result?.usedSize;
    assert.ok(heap0 > 0, `긍정 전제: 힙 크기를 읽음 ${heap0}`);
    await app.w.ev(`(() => { window.__wid4m = 0; new MutationObserver(() => { window.__wid4m++; }).observe(document.querySelector('[data-widget-body]'), { subtree: true, childList: true, characterData: true, attributes: true }); return 1; })()`);
    const t0 = Date.now();
    const jobs = [];
    for (let i = 0; i < 2000; i++) {
      jobs.push(raw(app.port, Buffer.from(`GET http://127.0.0.1:${d.port}/n${i} HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\nConnection: close\r\n\r\n`, 'latin1')));
      if (i % 20 === 19) await sleep(50);
    }
    const outs = await Promise.all(jobs);
    const secs = (Date.now() - t0) / 1000;
    const calls = await app.w.ev('window.__wid4m');
    const answered = outs.filter((o) => o.startsWith('HTTP/1.1 ')).length;
    assert.ok(answered >= 1900, `긍정 전제: 대부분 응답받음(${answered}/2000)`);
    assert.ok(calls > 0, `긍정 전제: 부하 중 위젯 본문이 바뀜(${calls})`);
    assert.ok(calls / secs <= 3, `위젯 본문 변경 콜백 초당 3번 이하: ${calls}번 / ${secs.toFixed(1)}초`);
    // [WID-6] 응답을 못 받은 요청도 기록되므로 비교 기준은 "main 줄 수"(둘 다 기록 기준). 응답 받은 수는 아래 한계로만 본다
    let seen = null;
    await waitFor(async () => { const c = await count(app); const r = (await mainRows(app)).length; seen = [c, r]; return c === r && c >= c0 + answered; }, 3000, `위젯 건수 = main 줄 수, ≥ ${c0} + ${answered}`);
    assert.equal(seen[0], seen[1], '위젯 건수 = main 줄 수');
    const n = await app.w.ev('document.querySelectorAll("[data-widget-flow]").length');
    assert.ok(n >= 1 && n <= 8, `위젯 줄 ≤ 8: ${n}`);
    await app.w.send('HeapProfiler.collectGarbage');
    const heap1 = (await app.w.send('Runtime.getHeapUsage')).result?.usedSize;
    assert.ok(heap1 - heap0 <= 20 * 1024 * 1024, `위젯 힙 기준선 +20MiB 이하: ${heap0} → ${heap1}`);
    // 새 기록이 1초 안에 맨 위
    assert.equal((await curl(['-x', x(app.port), `http://localhost:${d.port}/top`])).code, '200');
    await waitFor(async () => String((await widgetRows(app))[0] ?? '').includes(`localhost:${d.port}`), 1000, '새 기록(localhost)이 1초 안에 맨 위');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('WID-4 멈춤: 위젯 단추 = 코어 상태, main·위젯 어느 쪽에서 바꿔도 1초 안에 맞음, 멈춘 동안 건수·줄 그대로(WD17)', async () => {
  const exe = build();
  const d = await dest();
  const app = await launch(exe);
  try {
    await waitFor(async () => (await btn(app.w)) === label(false), 1000, '시작 직후 위젯 단추 = "기록 멈춤"(코어 false)');
    assert.equal(await corePaused(app), false);
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/first`])).code, '200');
    await waitFor(async () => (await count(app)) === 1, 2000, '위젯 건수 1');
    // main에서 멈춤 → 위젯 단추
    assert.equal(await click(app.m), true, 'main 멈춤 단추');
    await waitFor(async () => (await btn(app.w)) === label(true), 1000, 'main 멈춤 → 1초 안에 위젯 "기록 다시 시작"');
    const rows0 = await widgetRows(app);
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/while-paused`])).code, '200', '멈춘 동안 중계');
    await sleep(1000);
    assert.equal(await count(app), 1, '멈춘 동안 위젯 건수 그대로');
    assert.deepEqual(await widgetRows(app), rows0, '멈춘 동안 위젯 줄 그대로');
    // 위젯에서 재개 → main 상태·코어
    assert.equal(await click(app.w), true, '위젯 멈춤 단추');
    await waitFor(async () => !String((await state(app)) ?? '').includes('기록 멈춤') && (await btn(app.m)) === label(false), 1000, '위젯 재개 → 1초 안에 main 상태·단추');
    assert.equal(await corePaused(app), false);
    assert.equal((await curl(['-x', x(app.port), `http://localhost:${d.port}/after`])).code, '200');
    await waitFor(async () => (await count(app)) === 2 && String((await widgetRows(app))[0] ?? '').includes('localhost'), 1000, '재개 뒤 1초 안에 건수 +1·맨 위 줄');
    // 위젯에서 멈춤 → main
    assert.equal(await click(app.w), true);
    await waitFor(async () => String((await state(app)) ?? '').includes('기록 멈춤'), 1000, '위젯 멈춤 → main 기록 멈춤');
    // 번갈아 20번 빠르게 → 1초 뒤 세 곳 = 코어
    for (let i = 0; i < 20; i++) await click(i % 2 ? app.m : app.w);
    await sleep(1000);
    const p = await corePaused(app);
    assert.equal(typeof p, 'boolean', `코어 paused: ${p}`);
    assert.equal(await btn(app.w), label(p), `위젯 단추 = 코어(${p})`);
    assert.equal(await btn(app.m), label(p), `main 단추 = 코어(${p})`);
    assert.equal(String((await state(app)) ?? '').includes('기록 멈춤'), p, `main 상태 = 코어(${p})`);
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});
