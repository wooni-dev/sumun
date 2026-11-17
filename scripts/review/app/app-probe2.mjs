// [APP 검토 2] app-probe.mjs의 후속: (1) URL·헤더의 U+2028/U+2029가 목록·상세 줄을 나누는가(바이트를 정확히 보내는 원시 서버),
// (2) 실제 CSP 값과 인라인 스크립트·eval, (3) WebSocket·이동(location·window.open·form·a)으로 창이 바깥(로컬 목적지)에 닿는가와 그 요청 머리.
// 실행: node scripts/review/app/app-probe2.mjs
// 모든 주소는 127.0.0.1. 끝나면 app.close()가 sumun·드라이버 정리를 확인한다. test/core/_app.mjs는 읽기만 한다.
import net from 'node:net';
import { build, launchApp, freePort, waitFor, sleep } from '../../../test/core/_app.mjs';

// 원시 목적지: 연결마다 첫 머리를 남기고, 응답 헤더 x-sep에 U+2028 UTF-8 바이트를 그대로 넣는다
const heads = [];
let conns = 0;
const dest = net.createServer((k) => {
  conns++;
  let buf = Buffer.alloc(0);
  k.on('error', () => {});
  k.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    heads.push(buf.subarray(0, i).toString('latin1'));
    const body = Buffer.from('line1 FAKE-LINE para');
    k.end(Buffer.concat([
      Buffer.from('HTTP/1.1 200 OK\r\nx-sep: left'), Buffer.from(' X-Fake: injected', 'utf8'),
      Buffer.from(`\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`), body,
    ]));
  });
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
const log = (k, v) => console.log(`${k}\t${typeof v === 'string' ? v : JSON.stringify(v)}`);
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  for (const u of ['/plain', '/a FAKE-ROW', '/b FAKE-PARA', '/c⁢⁪d']) {
    const r = await raw(port, Buffer.concat([Buffer.from(`GET http://127.0.0.1:${D}`), Buffer.from(u, 'utf8'), Buffer.from(` HTTP/1.1\r\nHost: 127.0.0.1:${D}\r\nConnection: close\r\n\r\n`)]));
    log(`프록시 응답 ${JSON.stringify(u)}`, r.split('\r\n')[0]);
  }
  await sleep(1500);
  const rows = await app.script(`return [...document.querySelectorAll('[data-flow]')].map((e) => ({ t: JSON.stringify(e.textContent), h: Math.round(e.getBoundingClientRect().height), hidden: e.dataset.hidden ?? null }));`);
  for (const r of rows) log('줄(높이 px)', r);
  await app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes('/plain')); e && e.click(); return !!e;`);
  await sleep(1500);
  log('상세 헤더 x-sep', await app.script(`const d = document.querySelector('[data-detail]'); const i = [...d.querySelectorAll('dt')].findIndex((x) => x.textContent === 'x-sep'); const dd = d.querySelectorAll('dd')[i]; return dd ? { v: JSON.stringify(dd.textContent), h: Math.round(dd.getBoundingClientRect().height), one: Math.round(d.querySelector('dd').getBoundingClientRect().height) } : null;`));
  log('상세 응답 본문 pre', await app.script(`const p = document.querySelector('[data-detail-body="resp"]'); return p ? { v: JSON.stringify(p.textContent), h: Math.round(p.getBoundingClientRect().height) } : null;`));

  // (2) CSP
  log('자기 페이지 응답의 CSP 머리', await app.asyncScript(`const done = arguments[arguments.length - 1]; fetch(location.href).then((r) => done(r.headers.get('content-security-policy')), (e) => done('fetch 실패 ' + e));`));
  log('meta CSP', await app.script(`return [...document.querySelectorAll('meta[http-equiv]')].map((m) => m.content);`));
  log('인라인 스크립트 주입', await app.asyncScript(`const done = arguments[arguments.length - 1]; const s = document.createElement('script'); s.textContent = 'window.__inl = 1'; document.body.append(s); setTimeout(() => done(window.__inl ?? null), 300);`));
  log('인라인 이벤트 처리기 주입', await app.asyncScript(`const done = arguments[arguments.length - 1]; const d = document.createElement('div'); d.setAttribute('onclick', 'window.__oc = 1'); document.body.append(d); d.click(); setTimeout(() => done(window.__oc ?? null), 300);`));
  log('setTimeout(문자열)', await app.asyncScript(`const done = arguments[arguments.length - 1]; try { setTimeout('window.__st = 1', 0); } catch (e) {} setTimeout(() => done(window.__st ?? null), 300);`));

  // (3) WebSocket — 목적지 연결 수로 판정
  let c0 = conns;
  log('WebSocket', await app.asyncScript(`const done = arguments[arguments.length - 1]; let r = 'none'; try { const w = new WebSocket('ws://127.0.0.1:${D}/ws'); w.onerror = () => r = 'error'; w.onopen = () => r = 'open'; } catch (e) { r = 'throw ' + e.name; } setTimeout(() => done(r), 1000);`));
  log('WebSocket으로 목적지 연결 수', conns - c0);

  // (3) 이동 — 각 방식마다 목적지가 받은 머리 첫 줄과 Sec-Fetch·Referer
  const navs = {
    location: `location.href = 'http://127.0.0.1:${D}/nav-location?secret=1';`,
    open: `window.open('http://127.0.0.1:${D}/nav-open');`,
    form: `const f = document.createElement('form'); f.method = 'POST'; f.action = 'http://127.0.0.1:${D}/nav-form'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.submit();`,
    anchor: `const a = document.createElement('a'); a.href = 'http://127.0.0.1:${D}/nav-a'; document.body.append(a); a.click();`,
    iframe: `const fr = document.createElement('iframe'); fr.src = 'http://127.0.0.1:${D}/nav-iframe'; document.body.append(fr);`,
  };
  for (const [k, js] of Object.entries(navs)) {
    const h0 = heads.length;
    c0 = conns;
    try { await app.script(`setTimeout(() => { ${js} }, 0); return true;`); } catch (e) { log(`이동 ${k} 스크립트 오류`, String(e).slice(0, 120)); }
    await sleep(1500);
    let where = null;
    try { where = await app.script('return location.href;'); } catch (e) { where = 'err ' + String(e).slice(0, 80); }
    const got = heads.slice(h0).map((h) => h.split('\r\n').filter((l, i) => i === 0 || /^(sec-fetch|referer|origin|content-type|user-agent)/i.test(l)).join(' | '));
    log(`이동 ${k}: 창 주소`, where);
    log(`이동 ${k}: 목적지 연결 ${conns - c0}, 받은 요청`, got);
  }
  log('창 개수(WebDriver)', await app.script('return window.length;'));
} finally {
  await app.close();
  dest.close();
}
console.log('정리 확인: app.close() 통과(sumun·드라이버 포트 없음)');
