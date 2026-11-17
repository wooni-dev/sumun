// [APP 검토] 이번 빌드 앱을 WebDriver로 켜서 (1) 기록 글자 주입·줄 나눔 문자, (2) 창 명령 입력 검사, (3) 외부 자원·이동 차단을 실측한다.
// 실행: node scripts/review/app/app-probe.mjs
// 프록시·목적지·드라이버는 모두 127.0.0.1. 바깥 인터넷으로 보내지 않는다. 끝나면 app.close()가 sumun·드라이버 정리를 확인한다.
// 도우미는 test/core/_app.mjs를 읽기만 한다(고치지 않음).
import net from 'node:net';
import http from 'node:http';
import { build, launchApp, freePort, waitFor, sleep } from '../../../test/core/_app.mjs';

const hits = [];
const dest = http.createServer((req, res) => {
  hits.push(req.url);
  res.setHeader('x-evil', '<img src=x onerror="window.__pwn=1">');
  res.setHeader('x-sep', Buffer.from('left FAKE-HEADER: injected', 'utf8').toString('latin1'));
  res.end('ok');
});
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
const D = dest.address().port;

function raw(port, buf) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(buf));
    setTimeout(() => k.destroy(), 5000);
  });
}

const exe = build();
const port = await freePort();
const app = await launchApp(exe, String(port));
const report = [];
const log = (k, v) => { report.push([k, v]); console.log(`${k}\t${typeof v === 'string' ? v : JSON.stringify(v)}`); };
const call = (cmd, args) => app.asyncScript(`const done = arguments[arguments.length - 1];
  window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})
    .then((v) => done({ ok: true, v: JSON.stringify(v)?.slice(0, 160) ?? String(v) }), (e) => done({ ok: false, e: String(e).slice(0, 160) }));`);
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');

  // (1) 기록 글자: URL에 U+2028·RLO·태그 모양 글자, 응답 헤더에 태그·U+2028
  const urls = [
    `/normal-row`,
    `/sep FAKE-ROW-GET-http://bank.example/ 200`,
    `/rlo‮txt.exe`,
    `/<svg/onload=window.__pwn=2>`,
    `/inv⁢⁪isible`,
  ];
  for (const u of urls) {
    const r = await raw(port, Buffer.concat([Buffer.from(`GET http://127.0.0.1:${D}`), Buffer.from(u, 'utf8'), Buffer.from(` HTTP/1.1\r\nHost: 127.0.0.1:${D}\r\nConnection: close\r\n\r\n`)]));
    log(`프록시 응답 ${JSON.stringify(u).slice(0, 40)}`, r.split('\r\n')[0]);
  }
  await sleep(1500);
  const rows = await app.script(`return [...document.querySelectorAll('[data-flow]')].map((e) => ({ t: e.textContent, h: e.getBoundingClientRect().height, hidden: e.dataset.hidden ?? null }));`);
  for (const r of rows) log('줄', r);
  // 상세: U+2028 헤더 줄을 고른다
  await app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes('normal-row')); e && e.click(); return !!e;`);
  await sleep(1500);
  const det = await app.script(`const d = document.querySelector('[data-detail]'); const dd = [...d.querySelectorAll('dt')].map((x, i) => ({ name: x.textContent, value: d.querySelectorAll('dd')[i].textContent, h: d.querySelectorAll('dd')[i].getBoundingClientRect().height })); return dd;`);
  for (const r of det) log('상세 헤더', r);
  log('스크립트 실행됨(window.__pwn)', await app.script('return window.__pwn ?? null;'));
  log('img 요소 수(상세·목록)', await app.script('return document.querySelectorAll("#flows img, [data-detail] img, svg").length;'));

  // (2) 창 명령 입력 검사
  const cases = [
    ['flow_detail', { id: 1 }],
    ['flow_detail', { id: '1' }],
    ['flow_detail', { id: -1 }],
    ['flow_detail', { id: 1.5 }],
    ['flow_detail', { id: 1e20 }],
    ['flow_detail', { id: 1, decode: 'yes' }],
    ['flow_detail', { id: 1, extra: 1 }],
    ['flows_since', { after: 0, filter: { host: 'x', evil: 1 } }],
    ['flows_since', { after: 0, filter: { statuses: [200.5] } }],
    ['flows_since', { after: 0, filter: { statuses: [999] } }],
    ['flows_since', { after: 0, filter: { host: 'a'.repeat(300) } }],
    ['flows_since', { after: 0, filter: { methods: Array(33).fill('GET') } }],
    ['flows_since', { after: 0, filter: { host: '<b>x</b>' } }],
    ['flows_since', { after: -1 }],
    ['set_paused', { paused: 'true' }],
    ['plugin:shell|open', { path: 'calc' }],
    ['plugin:event|listen', { event: 'x', target: { kind: 'Any' }, handler: 1 }],
    ['plugin:webview|create_webview_window', { options: { label: 'x', url: 'http://127.0.0.1:1/' } }],
    ['no_such_command', {}],
  ];
  for (const [c, a] of cases) log(`invoke ${c} ${JSON.stringify(a).slice(0, 70)}`, await call(c, a));

  // (3) 외부 자원: 창에서 목적지(로컬)로 fetch·img·script·css를 시도 — 목적지가 받은 요청 수로 판정
  const before = hits.length;
  const ext = await app.asyncScript(`const done = arguments[arguments.length - 1]; const base = 'http://127.0.0.1:${D}';
    const out = {};
    fetch(base + '/csp-fetch').then(() => out.fetch = 'ok', (e) => out.fetch = 'blocked:' + e.name);
    const i = new Image(); i.onerror = () => out.img = 'error'; i.onload = () => out.img = 'loaded'; i.src = base + '/csp-img';
    const s = document.createElement('script'); s.src = base + '/csp-script'; s.onerror = () => out.script = 'error'; document.head.append(s);
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = base + '/csp-css'; l.onerror = () => out.css = 'error'; document.head.append(l);
    try { new WebSocket('ws://127.0.0.1:${D}/csp-ws'); out.ws = 'created'; } catch (e) { out.ws = 'throw:' + e.name; }
    try { eval('1'); out.eval = 'ran'; } catch (e) { out.eval = 'blocked:' + e.name; }
    setTimeout(() => done(out), 1500);`);
  await sleep(500);
  log('창에서 바깥 자원 시도 결과', ext);
  log('목적지가 받은 창발 요청', hits.slice(before));
  // 이동: 창을 로컬 목적지로 보내려 함(on_navigation이 막아야 함)
  const b2 = hits.length;
  await app.script(`setTimeout(() => { location.href = 'http://127.0.0.1:${D}/nav-probe'; }, 0); return true;`);
  await sleep(1500);
  log('이동 뒤 창 주소', await app.script('return location.href;'));
  log('이동 시도로 목적지가 받은 요청', hits.slice(b2));
} finally {
  await app.close();
  dest.closeAllConnections();
  dest.close();
}
console.log('정리 확인: app.close() 통과(sumun·드라이버 포트 없음)');
