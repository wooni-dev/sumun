// [CORE 검토] 실제 앱(이번 빌드 sumun.exe)을 WebDriver로 켜고 curl·원시 소켓으로 CORE 목표 항목을 확인한다.
// 실행: node scripts/review/core/review-flow.mjs
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, launchApp, freePort, sleep, waitFor, curl, check, results, raw, server, ok, curlStat, listening, pyBind, connectResult } from './lib.mjs';

const exe = build();
const P = await freePort();
const D = await freePort();
const S = await freePort();
const SLOW = await freePort();
const R = await freePort();

const rowsOf = async (app) => (await app.rows()) ?? [];
const find = async (app, ...parts) => (await rowsOf(app)).find((t) => parts.every((p) => t.includes(p)));
const waitRow = (app, ms, ...parts) => waitFor(() => find(app, ...parts), ms, parts.join(' ')).catch(() => null);

// 목적지들
const dest = await server(D, (first) => {
  const p = first.split(' ')[1] ?? '';
  if (p.startsWith('/chunked')) return 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n';
  if (p.startsWith('/big')) return ok('x'.repeat(1024 * 1024 + 10));
  if (p.startsWith('/clte')) return 'HTTP/1.1 200 OK\r\nContent-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n';
  if (p.startsWith('/garbage')) return 'NOT HTTP\r\n\r\n';
  if (p.startsWith('/upgrade')) return 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\n\r\n';
  if (p.startsWith('/echohdr')) return null;
  return ok(`dest-ok ${p}`);
});
// 헤더 원문을 돌려주는 목적지(무엇이 넘어갔는지)
dest.server.removeAllListeners('connection');
dest.server.on('connection', (k) => {
  dest.connections++;
  dest.sockets.push(k);
  let buf = '';
  let answered = false;
  k.on('error', () => {});
  k.on('data', (d) => {
    buf += d.toString('latin1');
    const h = buf.indexOf('\r\n\r\n');
    if (h < 0 || answered) return;
    const first = buf.slice(0, buf.indexOf('\r\n'));
    const cl = /content-length:\s*(\d+)/i.exec(buf.slice(0, h));
    if (cl && buf.length - h - 4 < Number(cl[1])) return; // 몸을 다 받을 때까지
    answered = true;
    dest.requests.push({ first, head: buf.slice(0, h) });
    const p = first.split(' ')[1] ?? '';
    if (p.startsWith('/echohdr')) return k.end(ok(buf.slice(0, h)), 'latin1');
    if (p.startsWith('/chunked')) return k.end('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n', 'latin1');
    if (p.startsWith('/big')) return k.end(ok('x'.repeat(1024 * 1024 + 10)), 'latin1');
    if (p.startsWith('/clte')) return k.end('HTTP/1.1 200 OK\r\nContent-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n', 'latin1');
    if (p.startsWith('/garbage')) return k.end('NOT HTTP\r\n\r\n', 'latin1');
    if (p.startsWith('/upgrade')) return k.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\n\r\n', 'latin1');
    k.end(ok(`dest-ok ${p}`), 'latin1');
  });
});
// 연결만 받고 받은 바이트의 절반을 돌려주는 터널 목적지
const tun = { got: 0, sockets: [] };
const tunSrv = net.createServer((k) => {
  tun.sockets.push(k);
  k.on('error', () => {});
  k.on('data', (d) => { tun.got += d.length; k.write(Buffer.alloc(Math.floor(d.length / 2), 0x61)); });
});
await new Promise((r) => tunSrv.listen({ host: '127.0.0.1', port: S, exclusive: true }, r));
// 응답 머리를 3초 늦게 보내는 목적지
const slow = await server(SLOW, (first, k) => { setTimeout(() => k.end(ok('slow-done'), 'latin1'), 3000); return null; });

const px = ['-x', `http://127.0.0.1:${P}`];
const app = await launchApp(exe, P);
try {
  // ---- 1. 시작·바인딩 ----
  const st = await waitFor(async () => { const s = await app.state(); return s?.includes('켜짐') ? s : null; }, 15000, '켜짐').catch(() => null);
  check('1.1 상태 글자 켜짐 127.0.0.1:P', !!st && st.includes(`켜짐 127.0.0.1:${P}`), st);
  // netstat 줄의 로컬 주소 칸(2번째)만 본다
  const ls = listening(P).map((l) => l.split(/\s+/)[1]);
  check('1.2 리스너 로컬 주소는 127.0.0.1·[::1]만', ls.length === 2 && ls.includes(`127.0.0.1:${P}`) && ls.includes(`[::1]:${P}`), ls);
  check('1.3 다른 프로그램 SO_REUSEADDR로 127.0.0.1:P bind', null, pyBind('127.0.0.1', P, true));
  check('1.3b 다른 프로그램 SO_REUSEADDR로 [::1]:P bind', null, pyBind('::1', P, true));
  check('1.3c 다른 프로그램 옵션 없이 127.0.0.1:P bind', null, pyBind('127.0.0.1', P, false));

  // ---- 2. 평문 HTTP ----
  const r1 = await curl([...px, '-H', 'Cookie: sid=review', '--data-binary', 'hello-sumun', `http://127.0.0.1:${D}/submit?x=1`]);
  check('2.1 curl 평문 POST 200·목적지 본문', r1.code === '200' && r1.body === 'dest-ok /submit?x=1', r1);
  const row1 = await waitRow(app, 5000, 'POST', '/submit?x=1', '200');
  check('2.2 창에 POST 줄(메서드·URL·상태·연결 주소·크기)', !!row1 && row1.includes(`→ 127.0.0.1:${D}`) && row1.includes('요청 11B'), row1);
  const eh = await curl([...px, '-H', 'Proxy-Connection: keep-alive', '-H', 'Connection: X-Secret', '-H', 'X-Secret: 1', `http://127.0.0.1:${D}/echohdr`]);
  check('2.3 목적지가 받은 머리(origin-form·Host·Via·Connection: close, hop-by-hop 제거)', /^GET \/echohdr HTTP\/1\.1/.test(eh.body) && /Via: 1\.1 sumun/.test(eh.body) && !/X-Secret/i.test(eh.body) && !/Proxy-Connection/i.test(eh.body), eh.body.replace(/\r\n/g, ' | '));
  const ch = await curl([...px, `http://127.0.0.1:${D}/chunked`]);
  const chRow = await waitRow(app, 5000, '/chunked', '200');
  check('2.4 chunked 응답 중계·기록 크기는 푼 데이터(11B)', ch.body === 'hello world' && !!chRow && chRow.includes('응답 11B'), { body: ch.body, chRow });
  const big = await curlStat([...px, `http://127.0.0.1:${D}/big`]);
  const bigRow = await waitRow(app, 5000, '/big', '200');
  check('2.5 1MiB 넘는 응답: 중계는 전부, 줄에 (잘림)', big.size === 1024 * 1024 + 10 && !!bigRow && bigRow.includes('(잘림)'), { big, bigRow });
  // 응답 머리 전에 줄이 생기는가(N2)
  const slowP = curl([...px, `http://127.0.0.1:${SLOW}/slow`]);
  await sleep(1200);
  const early = await find(app, `/slow`);
  const slowR = await slowP;
  const lateRow = await waitRow(app, 5000, '/slow', '200');
  check('2.6 평문 줄이 응답 전에 생기고 나중에 상태가 채워짐', !!early && !early.includes(' 200') && slowR.code === '200' && !!lateRow, { early, lateRow });

  // ---- 3. CONNECT ----
  const k = net.connect({ host: '127.0.0.1', port: P });
  let head = '';
  k.on('error', () => {});
  k.on('data', (d) => { head += d.toString('latin1'); });
  await new Promise((r) => k.on('connect', r));
  k.write(`CONNECT localhost:${S} HTTP/1.1\r\nHost: localhost:${S}\r\n\r\n`);
  await waitFor(async () => head.includes('\r\n\r\n'), 5000, 'CONNECT 머리').catch(() => {});
  const openRow = await waitRow(app, 3000, `CONNECT localhost:${S}`);
  check('3.1 CONNECT 200·열린 동안 바로 줄(크기 없음)', head.startsWith('HTTP/1.1 200') && !!openRow && !openRow.includes('↑'), { first: head.split('\r\n')[0], openRow });
  k.write(Buffer.alloc(100, 0x62));
  await sleep(500);
  k.end();
  await sleep(300);
  for (const s of tun.sockets) s.end();
  const doneRow = await waitRow(app, 5000, `CONNECT localhost:${S}`, '↑');
  check('3.2 터널 끝나면 같은 줄에 ↑100B ↓50B·시간', !!doneRow && doneRow.includes('↑100B ↓50B'), doneRow);
  // 닿지 않는 공개 주소: 연결을 기다리는 동안에도 줄이 있어야 함
  const k2 = net.connect({ host: '127.0.0.1', port: P });
  let head2 = '';
  k2.on('error', () => {});
  k2.on('data', (d) => { head2 += d.toString('latin1'); });
  await new Promise((r) => k2.on('connect', r));
  const t0 = Date.now();
  k2.write('CONNECT 192.0.2.1:443 HTTP/1.1\r\nHost: 192.0.2.1:443\r\n\r\n');
  const pending = await waitRow(app, 2000, 'CONNECT 192.0.2.1:443');
  await waitFor(async () => head2.includes('\r\n\r\n'), 15000, '502').catch(() => {});
  const failRow = await waitRow(app, 3000, 'CONNECT 192.0.2.1:443', 'unreachable');
  check('3.3 닿지 않는 목적지: 줄은 시작 때(연결 전), 끝나면 502·unreachable', !!pending && !pending.includes('unreachable') && head2.startsWith('HTTP/1.1 502') && !!failRow, { pending, first: head2.split('\r\n')[0], ms: Date.now() - t0, failRow });
  k2.destroy();
  const ex = await curlStat([...px, '-I', 'https://example.com/']);
  const exRow = await waitRow(app, 5000, 'CONNECT example.com:443', '↑');
  check('3.4 실제 HTTPS(curl → example.com) 터널·크기', ex.code === '200' && !!exRow, { ex, exRow });

  // ---- 4. 목적지 판정 ----
  const before = dest.connections;
  const rb = await curl([...px, `http://lvh.me:${D}/rebind`]);
  const rbRow = await waitRow(app, 5000, 'lvh.me', 'rebind');
  check('4.1 lvh.me(→127.0.0.1) 평문 403·목적지 연결 0·줄에 막힌 주소', rb.code === '403' && dest.connections === before && !!rbRow && rbRow.includes('(127.0.0.1)'), { code: rb.code, body: rb.body, rbRow });
  const rbc = await raw(P, `CONNECT lvh.me:${D} HTTP/1.1\r\nHost: lvh.me:${D}\r\n\r\n`);
  check('4.2 CONNECT lvh.me 403', rbc.first.startsWith('HTTP/1.1 403') && dest.connections === before, rbc.first);
  const lhs = [];
  for (const h of ['localhost', 'localhost.', 'app.localhost', 'A.B.LOCALHOST.']) lhs.push([h, (await curl([...px, `http://${h}:${D}/lh`])).code]);
  check('4.3 localhost·*.localhost(대소문자·끝 점) → 루프백 200', lhs.every(([, c]) => c === '200'), lhs);
  const nums = [];
  for (const u of ['2130706433', '0x7f.0.0.1', '127.1', '0177.0.0.1', '127.0.0.1.', '0.0.0.0', 'localhost.evil.com']) {
    const r = await raw(P, `GET http://${u}:${D}/n HTTP/1.1\r\nHost: x\r\n\r\n`);
    nums.push([u, r.first]);
  }
  check('4.4 숫자 모양 이름·쓸모없는 IP는 400(localhost.evil.com은 이름 해석)', nums.slice(0, 6).every(([, f]) => f.startsWith('HTTP/1.1 400')), nums);
  const v6m = await raw(P, `GET http://[::ffff:127.0.0.1]:${D}/v6m HTTP/1.1\r\nHost: x\r\n\r\n`);
  check('4.5 IP 글자(v4 품은 v6)는 사용자가 친 주소로 보고 연결', null, v6m.first);
  const loops = [];
  for (const [label, req] of [
    ['평문 127.0.0.1:P', `GET http://127.0.0.1:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`],
    ['평문 localhost:P', `GET http://localhost:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`],
    ['평문 [::1]:P', `GET http://[::1]:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`],
    ['평문 [::ffff:127.0.0.1]:P', `GET http://[::ffff:127.0.0.1]:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`],
    ['평문 lvh.me:P', `GET http://lvh.me:${P}/ HTTP/1.1\r\nHost: x\r\n\r\n`],
    ['CONNECT 127.0.0.1:P', `CONNECT 127.0.0.1:${P} HTTP/1.1\r\nHost: x\r\n\r\n`],
    ['Via sumun', `GET http://127.0.0.1:${D}/via HTTP/1.1\r\nHost: x\r\nVia: 1.1 sumun\r\n\r\n`],
  ]) loops.push([label, (await raw(P, req)).first]);
  check('4.6 루프 508', loops.every(([, f]) => f.startsWith('HTTP/1.1 508')), loops);

  // ---- 5. 이상한 입력 ----
  const odd = [];
  for (const [label, req, want] of [
    ['맨 LF', `GET http://127.0.0.1:${D}/a HTTP/1.1\nHost: x\n\n`, '400'],
    ['origin-form', `GET / HTTP/1.1\r\nHost: 127.0.0.1:${D}\r\n\r\n`, '400'],
    ['CL+TE', `POST http://127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`, '400'],
    ['CL 두 개', `POST http://127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nContent-Length: 4\r\n\r\nabcd`, '400'],
    ['TE gzip', `POST http://127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n`, '400'],
    ['CL +3', `POST http://127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\nContent-Length: +3\r\n\r\nabc`, '400'],
    ['Expect 이상', `POST http://127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\nExpect: foo\r\nContent-Length: 1\r\n\r\na`, '417'],
    ['머리 70KiB', `GET http://127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\nX: ${'a'.repeat(70 * 1024)}\r\n\r\n`, '431'],
    ['헤더 101개', `GET http://127.0.0.1:${D}/a HTTP/1.1\r\n${Array.from({ length: 101 }, (_, i) => `H${i}: v`).join('\r\n')}\r\n\r\n`, '431'],
    ['userinfo @', `GET http://user@127.0.0.1:${D}/a HTTP/1.1\r\nHost: x\r\n\r\n`, '400'],
    ['응답 CL+TE', `GET http://127.0.0.1:${D}/clte HTTP/1.1\r\nHost: x\r\n\r\n`, '502'],
    ['응답 HTTP 아님', `GET http://127.0.0.1:${D}/garbage HTTP/1.1\r\nHost: x\r\n\r\n`, '502'],
    ['응답 101', `GET http://127.0.0.1:${D}/upgrade HTTP/1.1\r\nHost: x\r\n\r\n`, '502'],
    ['chunked 요청 뒤 덧붙은 바이트', `POST http://127.0.0.1:${D}/echohdr HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\nGET /smuggled HTTP/1.1\r\n\r\n`, '200'],
  ]) {
    const r = await raw(P, req);
    odd.push([label, want, r.first, r.out.includes('Content-Type: text/plain; charset=utf-8') || want === '200']);
  }
  check('5.1 이상한 요청·응답은 고정 오류 응답', odd.every(([, w, f]) => f.startsWith(`HTTP/1.1 ${w}`)), odd);
  check('5.2 덧붙은 바이트는 목적지로 안 감', !dest.requests.some((q) => q.first.includes('/smuggled')), dest.requests.map((q) => q.first).slice(-3));
  const after = await curl([...px, `http://127.0.0.1:${D}/after-odd`]);
  check('5.3 이상한 입력 뒤에도 중계·켜짐', after.code === '200' && (await app.state()).includes('켜짐'), after.code);
  const errRows = (await rowsOf(app)).filter((t) => /bad-request|headers-too-large|bad-response/.test(t));
  const allRows = await rowsOf(app);
  check('5.4 거절도 기록됨(줄 수)', errRows.length >= 10, `${errRows.length}줄 / 전체 ${allRows.length}줄, 끝 5줄: ${allRows.slice(-5).join(' / ')}`);

  // ---- 6. 창 안전 ----
  await raw(P, `GET http://127.0.0.1:${D}/<img src=x onerror="document.title='pwn'"> HTTP/1.1\r\nHost: x\r\n\r\n`);
  await raw(P, `GET http://127.0.0.1:${D}/%3Cimg%20src=x%20onerror=alert(1)%3E HTTP/1.1\r\nHost: x\r\n\r\n`);
  await sleep(1000);
  const dom = await app.script('return { imgs: document.querySelectorAll("#flows img").length, title: document.title, raw: [...document.querySelectorAll("[data-flow]")].map(e=>e.textContent).filter(t=>t.includes("onerror")) };');
  check('6.1 기록 글자는 textContent(태그가 요소가 되지 않음)', dom.imgs === 0 && dom.title === 'sumun', dom);
  const inv = await app.asyncScript(`const done = arguments[arguments.length-1]; const I = window.__TAURI_INTERNALS__; const out = {};
    const t = async (k, c, a) => { try { out[k] = 'ok ' + JSON.stringify(await I.invoke(c, a)); } catch (e) { out[k] = 'ERR ' + String(e).slice(0, 120); } };
    (async () => { await t('event_listen', 'plugin:event|listen', { event: 'x', target: { kind: 'Any' }, handler: 1 });
      await t('window_close', 'plugin:window|close', {}); await t('set_paused_str', 'set_paused', { paused: 'yes' });
      await t('set_paused_none', 'set_paused', {}); await t('flows_since_big', 'flows_since', { after: 0 }); done(out); })();`);
  if (inv.flows_since_big) inv.flows_since_big = inv.flows_since_big.slice(0, 60);
  check('6.2 목록 밖 명령·틀린 인자는 거절', /^ERR/.test(inv.event_listen) && /^ERR/.test(inv.window_close) && /^ERR/.test(inv.set_paused_str) && /^ERR/.test(inv.set_paused_none), inv);
  const csp = await app.script('const s=document.createElement("script"); s.textContent="window.__inl=1"; document.body.append(s); return { inline: window.__inl === 1, loc: location.href };');
  check('6.3 CSP가 인라인 스크립트를 막음', csp.inline === false, csp);
  await app.script('location.href = "http://example.com/"; return 1;').catch(() => {});
  await sleep(1500);
  const loc = await app.script('return location.href;').catch((e) => String(e));
  check('6.4 바깥 페이지 이동 차단', String(loc).includes('tauri.localhost'), loc);

  // ---- 7. 기록 멈춤 ----
  const slowP2 = curl([...px, `http://127.0.0.1:${SLOW}/inflight`]);
  await sleep(500);
  await app.click('button[data-action="pause"]');
  await sleep(700);
  const n1 = (await rowsOf(app)).length;
  const btn = await app.script('return document.querySelector("button[data-action=pause]").textContent;');
  const pr = await curl([...px, `http://127.0.0.1:${D}/during-pause`]);
  const prc = await raw(P, `CONNECT localhost:${S} HTTP/1.1\r\nHost: x\r\n\r\n`, 800);
  await slowP2;
  await sleep(1200);
  const n2 = (await rowsOf(app)).length;
  const stP = await app.state();
  const inflight = await find(app, '/inflight', '200');
  check('7.1 멈춤: 중계는 계속, 새 줄 없음, 상태·버튼 글자', pr.code === '200' && prc.first.startsWith('HTTP/1.1 200') && n2 === n1 && stP.includes('기록 멈춤') && btn === '기록 다시 시작' && dest.requests.some((q) => q.first.includes('/during-pause')), { n1, n2, stP, btn });
  check('7.2 멈추기 전에 시작한 요청은 끝까지 기록', !!inflight, inflight);
  check('7.3 멈춘 동안 포트 그대로', listening(P).length === 2, listening(P));
  await app.click('button[data-action="pause"]');
  await sleep(500);
  await curl([...px, `http://127.0.0.1:${D}/after-resume`]);
  check('7.4 다시 시작하면 기록', !!(await waitRow(app, 3000, '/after-resume', '200')), '');
} catch (e) {
  check('스크립트 오류', false, String(e?.stack ?? e));
} finally {
  await app.close().catch((e) => console.log('close 오류', String(e)));
  for (const k of tun.sockets) k.destroy();
  tunSrv.close();
  await dest.close();
  await slow.close();
}
console.log(`\n합계: PASS ${results.filter((r) => r.pass === true).length}, FAIL ${results.filter((r) => r.pass === false).length}, INFO ${results.filter((r) => r.pass === null).length}`);
process.exit(0);
