// [APP-3] 실제 앱(이번 빌드 sumun.exe): 필터 입력(호스트·메서드·상태)과 커서. 사례 docs/ai/app-cases.md X17·X18, 오탐 Y6, 결정 Z8~Z11.
// 화면: input[data-filter=host|method|status], button[data-action="filter"], [data-filter-state](결과 문구).
// 문구: 빈 필터 "필터 없음", 맞으면 "필터: 호스트 … · 메서드 A·B · 상태 200·404"(있는 것만, 포트를 뗐으면 "포트" 안내 포함), 틀리면 "필터 적용 안 됨…"(이전 필터 그대로).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, waitFor, curl } from '../core/_app.mjs';

const ch = (...c) => String.fromCharCode(...c);

async function dest(host) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url.startsWith('/nf')) { res.writeHead(404); return res.end('nf'); }
      res.end(`dest:${req.url}`);
    });
  });
  await new Promise((r) => server.listen(0, host, r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

const setFilter = (app, { host = '', method = '', status = '' } = {}) => app.script(`
  const q = (s) => document.querySelector(s);
  const h = q('input[data-filter="host"]'), m = q('input[data-filter="method"]'), s = q('input[data-filter="status"]'), b = q('button[data-action="filter"]');
  if (!h || !m || !s || !b) return false;
  h.value = ${JSON.stringify(host)}; m.value = ${JSON.stringify(method)}; s.value = ${JSON.stringify(status)};
  for (const i of [h, m, s]) i.dispatchEvent(new Event('input', { bubbles: true }));
  b.click(); return true;`);
const fstate = (app) => app.script('const e = document.querySelector("[data-filter-state]"); return e ? e.textContent : null;');
const ids = (app) => app.script('return [...document.querySelectorAll("[data-flow]")].map((e) => Number(e.dataset.flow));');
// 창 줄은 rev 순으로 붙는다(나중에 바뀐 줄이 뒤로) — 집합으로 비교하려고 정렬
const sortedIds = async (app) => (await ids(app)).sort((a, b) => a - b);
// 코어가 그 필터로 돌려주는 줄 id(창이 아니라 명령으로 직접 — 500줄씩 이어 받음)
const coreIds = (app, filter) => app.asyncScript(`const done = arguments[arguments.length - 1];
  (async () => { const out = []; let after = 0;
    for (;;) { const fs = await window.__TAURI_INTERNALS__.invoke('flows_since', { after, filter: ${JSON.stringify(filter)} });
      for (const f of fs) { out.push(f.id); if (f.rev > after) after = f.rev; }
      if (fs.length < 500) break; }
    return [...new Set(out)].sort((a, b) => a - b); })().then(done, (e) => done('err:' + e));`);

// 필터를 걸고 결과 문구가 want(글자 또는 판정 함수)가 될 때까지. 같은 문구가 이어지지 않게 먼저 빈 필터로 되돌린다
async function apply(app, f, want) {
  assert.equal(await setFilter(app, {}), true, '필터 입력·적용 버튼이 있음');
  await waitFor(async () => (await fstate(app)) === '필터 없음', 5000, '빈 필터 → "필터 없음"');
  assert.equal(await setFilter(app, f), true);
  const ok = typeof want === 'function' ? want : (t) => t === want;
  await waitFor(async () => { const t = await fstate(app); return t != null && t !== '필터 없음' && ok(t); }, 5000, `필터 ${JSON.stringify(f)} → ${typeof want === 'function' ? '판정' : want}`);
  return fstate(app);
}
const rejected = (t) => t.startsWith('필터 적용 안 됨');

test('X17·Z8·Z9: 입력 정규화 — 공백·대소문자·끝 점, *. 접두, IPv6 같은 값, 포트는 떼고 안내, Unicode는 punycode, 틀린 값은 고정 오류(200.5가 200이 되지 않음)', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    // 맞는 값 → 정규화한 문구
    const good = [
      [{ host: ' Example.COM. ' }, '필터: 호스트 example.com'],
      [{ host: '*.example.com' }, '필터: 호스트 *.example.com'],
      [{ host: '[::1]' }, '필터: 호스트 [::1]'],
      [{ host: '0:0:0:0:0:0:0:1' }, '필터: 호스트 [::1]'],
      [{ host: '::1' }, '필터: 호스트 [::1]'],
      [{ host: '127.0.0.1' }, '필터: 호스트 127.0.0.1'],
      [{ host: `b${ch(0xfc)}cher.de` }, '필터: 호스트 xn--bcher-kva.de'],
      [{ host: `${ch(0x430)}pple.com` }, '필터: 호스트 xn--pple-43d.com'],
      [{ method: 'get, POST' }, '필터: 메서드 GET·POST'],
      [{ method: 'GET,GET' }, '필터: 메서드 GET'],
      [{ status: '200' }, '필터: 상태 200'],
      [{ status: '404,500' }, '필터: 상태 404·500'],
      [{ host: 'localhost', method: 'post', status: '201' }, '필터: 호스트 localhost · 메서드 POST · 상태 201'],
    ];
    for (const [f, want] of good) assert.equal(await apply(app, f, want), want, JSON.stringify(f));
    // 포트: 떼고 안내(Z8)
    for (const h of ['example.com:8080', '[::1]:8080']) {
      const t = await apply(app, { host: h }, (s) => s.startsWith('필터: 호스트 '));
      assert.equal(t.startsWith(`필터: 호스트 ${h.slice(0, h.lastIndexOf(':'))}`) && t.includes('포트'), true, `${h} → 포트 뗌·안내: ${t}`);
    }
    // 틀린 값 → 고정 오류
    const longHost = 'a.'.repeat(127) + 'ab';
    assert.equal(longHost.length, 256);
    const bad = [
      { host: '*.' }, { host: '*' }, { host: '**.x' }, { host: '*.*.x' }, { host: longHost },
      { method: Array.from({ length: 33 }, (_, i) => `M${i}`).join(',') }, { method: 'G E T' },
      ...['2xx', '099', '600', '-1', '1e2', '200.0', '200.5', '0x1F4', ch(0xff12, 0xff10, 0xff10)].map((status) => ({ status })),
      { status: Array.from({ length: 33 }, (_, i) => String(200 + i)).join(',') },
    ];
    for (const f of bad) assert.equal(rejected(await apply(app, f, rejected)), true, JSON.stringify(f));
    // U+202E 값: 오류이거나 punycode — 어느 쪽이든 문구에 그 글자가 되비치지 않는다
    const rlo = await apply(app, { host: `a${ch(0x202e)}b.com` }, (t) => rejected(t) || t.startsWith('필터: 호스트 xn--'));
    assert.equal(rlo.includes(ch(0x202e)), false, 'U+202E가 문구에 없음');
    assert.equal((await app.state())?.includes('켜짐'), true, '앱이 계속 켜짐');
  } finally {
    await app.close();
  }
});

test('X17 긍정 전제·Y6·X18: 맞는 필터는 줄을 줄이고 풀면 원래대로, 틀린 필터는 이전 필터 유지, 창 줄 = 코어 결과(이전 줄 0·중복 0), 상태 200 필터에서 CONNECT가 200 뒤 곧 보임, 지운 줄 0', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const d = await dest('127.0.0.1');
  const d6 = await dest('::1');
  const proxy = `http://127.0.0.1:${port}`;
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'app3-'));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/a-mark`]);
    await curl(['-x', proxy, '-X', 'POST', '-d', 'x', `http://localhost:${d.port}/b-mark`]);
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/nf-mark`]);
    // [::1] 목적지는 원시 소켓으로 — curl 8.21은 -g -x로 IPv6 주소를 보내면 요청 없이 종료 코드 27 [확인됨: scripts/probe/app3-rows.mjs]
    await new Promise((res) => {
      const k = net.connect({ host: '127.0.0.1', port });
      k.on('data', () => {});
      k.on('error', res);
      k.on('close', res);
      k.on('connect', () => k.write(`GET http://[::1]:${d6.port}/v6-mark HTTP/1.1\r\nHost: [::1]:${d6.port}\r\nConnection: close\r\n\r\n`));
      setTimeout(() => k.destroy(), 5000);
    });
    const all = ['/a-mark', '/b-mark', '/nf-mark', '/v6-mark'];
    await waitFor(async () => { const r = await app.rows(); return all.every((m) => r.some((t) => t.includes(m))); }, 5000, '네 줄');
    const only = async (want, label) => {
      const r = await app.rows();
      assert.equal(r.length > 0 && r.every((t) => want.some((m) => t.includes(m))), true, `${label}: 걸린 줄만 ${JSON.stringify(r)}`);
      const i = await ids(app);
      assert.equal(new Set(i).size, i.length, `${label}: 중복 줄 0`);
    };

    await apply(app, { host: '127.0.0.1' }, '필터: 호스트 127.0.0.1');
    await only(['/a-mark', '/nf-mark'], '호스트 127.0.0.1(필터 바꾼 직후 — 이전 줄 0)');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/a-mark')), 3000, '/a-mark 보임');
    assert.deepEqual(await sortedIds(app), await coreIds(app, { host: '127.0.0.1', methods: [], statuses: [] }), '창 줄 = 코어 결과');

    // Y6: localhost에 :포트를 붙여도 정한 대로(포트 뗌)
    const lt = await apply(app, { host: `localhost:${d.port}` }, (t) => t.startsWith('필터: 호스트 localhost'));
    assert.equal(lt.includes('포트'), true);
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/b-mark')), 3000, '/b-mark 보임');
    await only(['/b-mark'], '호스트 localhost');

    await apply(app, { host: '::1' }, '필터: 호스트 [::1]');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/v6-mark')), 3000, '/v6-mark 보임');
    await only(['/v6-mark'], '호스트 ::1');

    await apply(app, { method: 'post' }, '필터: 메서드 POST');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/b-mark')), 3000, 'POST 줄 보임');
    await only(['POST '], '메서드 POST');

    await apply(app, { status: '404' }, '필터: 상태 404');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/nf-mark')), 3000, '404 줄 보임');
    await only(['/nf-mark'], '상태 404');

    // 틀린 값은 이전 필터(상태 404)를 그대로 둔다
    assert.equal(await setFilter(app, { status: '200.5' }), true);
    await waitFor(async () => rejected((await fstate(app)) ?? ''), 5000, '200.5 → 적용 안 됨');
    await only(['/nf-mark'], '틀린 값 뒤에도 이전 필터');

    // 풀면 원래대로
    assert.equal(await setFilter(app, {}), true);
    await waitFor(async () => (await fstate(app)) === '필터 없음', 5000, '빈 필터 → "필터 없음"');
    await waitFor(async () => { const r = await app.rows(); return all.every((m) => r.some((t) => t.includes(m))); }, 5000, '빈 필터 → 네 줄 다시');

    // X18: 상태 200 필터를 건 채 CONNECT — 처음에는 상태 없음(안 보임), 200을 받은 뒤 곧 보임. 기준선 = 필터 없이 평문 줄이 보이기까지
    let t0 = Date.now();
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/base-mark`]);
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/base-mark')), 5000, '기준선 줄');
    const base = Date.now() - t0;
    await apply(app, { status: '200' }, '필터: 상태 200');
    const k = net.connect({ host: '127.0.0.1', port });
    let got = '';
    let tOk = 0;
    k.on('data', (b) => { got += b.toString('latin1'); if (!tOk && /^HTTP\/1\.1 200/.test(got)) tOk = Date.now(); });
    k.on('error', () => {});
    await new Promise((r) => k.on('connect', r));
    k.write(`CONNECT 127.0.0.1:${d.port} HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\n\r\n`);
    await waitFor(async () => tOk > 0, 5000, 'CONNECT 200');
    await waitFor(async () => (await app.rows()).some((t) => t.startsWith('CONNECT ')), 5000, 'CONNECT 줄');
    const lag = Date.now() - tOk;
    k.destroy();
    assert.ok(lag <= base + 1000, `CONNECT 200 → 줄 ${lag}ms ≤ 기준선 ${base}ms + 1,000ms`);
    await only(['/a-mark', '/b-mark', '/v6-mark', '/base-mark', 'CONNECT '], '상태 200');

    // X18: 보관 상한(256MiB)으로 지운 줄은 필터를 바꾸면 창에 없다. 1MiB 본문 300개
    const file = path.join(tmp, 'mib.bin');
    writeFileSync(file, Buffer.alloc(1024 * 1024, 120));
    await apply(app, { host: 'localhost' }, '필터: 호스트 localhost');
    for (let i = 0; i < 300; i += 10) {
      await Promise.all(Array.from({ length: 10 }, (_, j) => curl(['-x', proxy, '--data-binary', `@${file}`, `http://localhost:${d.port}/big-${i + j}`])));
    }
    await waitFor(async () => (await app.state())?.includes('지운 기록'), 10000, '긍정 전제: 코어가 지운 기록이 있음');
    await apply(app, { host: '127.0.0.1' }, '필터: 호스트 127.0.0.1');
    await apply(app, { host: 'localhost' }, '필터: 호스트 localhost');
    const want = await coreIds(app, { host: 'localhost', methods: [], statuses: [] });
    assert.equal(Array.isArray(want) && want.length > 100, true, `긍정 전제: 코어 결과 ${String(want).slice(0, 80)}`);
    await waitFor(async () => JSON.stringify(await sortedIds(app)) === JSON.stringify(want), 10000, '창 줄 = 코어 결과(지운 줄 0·빠진 줄 0)');
    assert.equal((await app.rows()).some((t) => t.includes('/b-mark')), false, '가장 먼저 지워진 /b-mark 줄 없음');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    d.close();
    d6.close();
    await app.close();
  }
});

test('X17 직접 호출: flows_since의 filter 인자는 코어가 다시 검사 — 틀리면 고정 문구로 거절(입력을 되비추지 않음), 없거나 null이면 전부', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const d = await dest('127.0.0.1');
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${d.port}/direct-mark`]);
    await curl(['-x', `http://127.0.0.1:${port}`, `http://localhost:${d.port}/other-mark`]);
    await waitFor(async () => (await app.rows()).length >= 2, 5000, '두 줄');
    const F = (o) => ({ host: '', methods: [], statuses: [], ...o });
    const call = (args) => app.asyncScript(`const done = arguments[arguments.length - 1];
      window.__TAURI_INTERNALS__.invoke('flows_since', ${JSON.stringify(args)}).then((v) => done({ ok: v.map((f) => f.url) }), (e) => done({ err: String(e) }));`);
    for (const f of [F({ host: '*' }), F({ host: 'zz-mark.*.x' }), F({ host: 'a'.repeat(256) }), F({ statuses: [600] }), F({ statuses: [99] }), F({ methods: ['G E T'] }), F({ methods: Array.from({ length: 33 }, (_, i) => `M${i}`) })]) {
      const r = await call({ after: 0, filter: f });
      assert.equal(r.err, '필터가 잘못됨', `거절·고정 문구: ${JSON.stringify(f).slice(0, 60)} → ${JSON.stringify(r).slice(0, 120)}`);
    }
    for (const f of [F({ statuses: [200.5] }), 'x', 5, F({ host: 5 })]) {
      const r = await call({ after: 0, filter: f });
      assert.equal(typeof r.err, 'string', `형이 틀리면 거절: ${JSON.stringify(f)}`);
      assert.equal(r.err.includes('zz-mark'), false);
    }
    const onlyOne = await call({ after: 0, filter: F({ host: '127.0.0.1' }) });
    assert.equal(onlyOne.ok?.length > 0 && onlyOne.ok.every((u) => u.includes('127.0.0.1')) && onlyOne.ok.some((u) => u.includes('/direct-mark')), true, `맞는 필터는 걸린 줄만: ${JSON.stringify(onlyOne)}`);
    for (const args of [{ after: 0 }, { after: 0, filter: null }]) {
      const r = await call(args);
      assert.equal(r.ok?.some((u) => u.includes('/other-mark')) && r.ok.some((u) => u.includes('/direct-mark')), true, `filter ${JSON.stringify(args.filter)} → 전부: ${JSON.stringify(r)}`);
    }
    assert.equal((await app.state())?.includes('켜짐'), true, '앱이 계속 켜짐');
  } finally {
    d.close();
    await app.close();
  }
});
