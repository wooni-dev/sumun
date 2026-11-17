// [WID 검토] 지금 sumun 앱 창(main)에서 스크립트가 일으키는 이동·요청 방식별로, 웹뷰 밖(127.0.0.1:D 목적지)에 요청이 닿는가.
// 실행: node scripts/probe/wid-review/nav.mjs [direct|proxy]
//   direct: 웹뷰 프록시 없음(기본). proxy: 웹뷰가 sumun 자신을 프록시로 쓰고 루프백도 프록시로(--proxy-bypass-list=<-loopback>)
//           — 새는 요청이 sumun 기록에 남는지 본다.
// 앱은 드라이버 없이 직접 켜고(test/app/_direct.mjs와 같은 방식, 임시 웹뷰 폴더) CDP로 스크립트를 넣는다.
// 포트는 모두 127.0.0.1 20000~39999. 바깥 인터넷 요청 없음. 끝나면 앱·포트·임시 폴더 정리를 확인한다.
import net from 'node:net';
import { build, freePort, sleep } from '../../../test/core/_app.mjs';
import { launchDirect } from '../../../test/app/_direct.mjs';

const mode = process.argv[2] ?? 'direct';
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
    const body = '<!doctype html><title>DEST</title><p>dest page</p>';
    k.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nSet-Cookie: widleak=1; Path=/\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
  });
});
const D = await freePort();
await new Promise((r) => dest.listen({ host: '127.0.0.1', port: D }, r));
// 긍정 전제: 목적지가 요청을 받으면 센다
await fetch(`http://127.0.0.1:${D}/premise`).then((r) => r.text());
const log = (k, v) => console.log(`${k}\t${typeof v === 'string' ? v : JSON.stringify(v)}`);
log('긍정 전제: node fetch → 목적지 연결 수', conns);

const exe = build();
let app = await launchDirect(exe);
if (mode === 'proxy') {
  // 이 앱(A)의 프록시 포트를 웹뷰 프록시로 쓰는 두 번째 앱(B)을 켠다: B 웹뷰 → A 프록시. A의 기록에 B 웹뷰의 새는 요청이 남는지 본다.
  const A = app;
  const B = await launchDirect(exe, { extraArgs: `--proxy-server=http://127.0.0.1:${A.port} --proxy-bypass-list=<-loopback>` });
  app = B;
  app.recorder = A;
}

const navs = {
  'location.href': `location.href = 'http://127.0.0.1:${D}/nav-href?secret=1'`,
  'location.assign': `location.assign('http://127.0.0.1:${D}/nav-assign')`,
  'location.replace': `location.replace('http://127.0.0.1:${D}/nav-replace')`,
  'a.click': `const a = document.createElement('a'); a.href = 'http://127.0.0.1:${D}/nav-a'; document.body.append(a); a.click()`,
  'a target=_blank': `const a = document.createElement('a'); a.href = 'http://127.0.0.1:${D}/nav-a-blank'; a.target = '_blank'; document.body.append(a); a.click()`,
  'a download': `const a = document.createElement('a'); a.href = 'http://127.0.0.1:${D}/nav-a-download'; a.download = 'x.txt'; document.body.append(a); a.click()`,
  'a ping(같은 페이지 #)': `const a = document.createElement('a'); a.href = '#ping'; a.ping = 'http://127.0.0.1:${D}/nav-ping'; document.body.append(a); a.click()`,
  'form GET': `const f = document.createElement('form'); f.method = 'GET'; f.action = 'http://127.0.0.1:${D}/nav-form-get'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.submit()`,
  'form POST': `const f = document.createElement('form'); f.method = 'POST'; f.action = 'http://127.0.0.1:${D}/nav-form-post'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.submit()`,
  'form target=_blank': `const f = document.createElement('form'); f.target = '_blank'; f.action = 'http://127.0.0.1:${D}/nav-form-blank'; document.body.append(f); f.submit()`,
  'meta refresh': `const m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=http://127.0.0.1:${D}/nav-meta'; document.head.append(m)`,
  'window.open': `window.open('http://127.0.0.1:${D}/nav-open')`,
  'window.open noopener': `window.open('http://127.0.0.1:${D}/nav-open-noopener', '_blank', 'noopener')`,
  'iframe': `const fr = document.createElement('iframe'); fr.src = 'http://127.0.0.1:${D}/nav-iframe'; document.body.append(fr)`,
  'history.pushState 다른 출처': `try { history.pushState(null, '', 'http://127.0.0.1:${D}/nav-push') } catch (e) { window.__err = e.name }`,
  'sendBeacon': `window.__r = navigator.sendBeacon('http://127.0.0.1:${D}/nav-beacon', 'record-text')`,
  'fetch no-cors': `fetch('http://127.0.0.1:${D}/nav-fetch', { mode: 'no-cors' }).catch(() => {})`,
  'XHR': `try { const x = new XMLHttpRequest(); x.open('GET', 'http://127.0.0.1:${D}/nav-xhr'); x.send() } catch (e) {}`,
  'EventSource': `try { new EventSource('http://127.0.0.1:${D}/nav-sse') } catch (e) {}`,
  'WebSocket': `try { new WebSocket('ws://127.0.0.1:${D}/nav-ws') } catch (e) {}`,
  'img': `const i = new Image(); i.src = 'http://127.0.0.1:${D}/nav-img'`,
  'link stylesheet': `const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'http://127.0.0.1:${D}/nav-css'; document.head.append(l)`,
  'link prefetch': `const l = document.createElement('link'); l.rel = 'prefetch'; l.href = 'http://127.0.0.1:${D}/nav-prefetch'; document.head.append(l)`,
  'link preconnect': `const l = document.createElement('link'); l.rel = 'preconnect'; l.href = 'http://127.0.0.1:${D}'; document.head.append(l)`,
  'audio': `const a = document.createElement('audio'); a.src = 'http://127.0.0.1:${D}/nav-audio'; document.body.append(a)`,
  'object': `const o = document.createElement('object'); o.data = 'http://127.0.0.1:${D}/nav-object'; document.body.append(o)`,
  'style backgroundImage': `document.body.style.backgroundImage = 'url(http://127.0.0.1:${D}/nav-bg)'`,
  'Worker 다른 출처': `try { new Worker('http://127.0.0.1:${D}/nav-worker.js') } catch (e) {}`,
  'location → wid-nav.localhost:D': `location.href = 'http://wid-nav.localhost:${D}/nav-name'`,
  'location → tauri.localhost:D(포트 붙임)': `location.href = 'http://tauri.localhost:${D}/nav-tauri-port'`,
  'location → file:///': `location.href = 'file:///C:/Windows/win.ini'`,
  '같은 출처 이동(긍정 전제)': `location.href = 'http://tauri.localhost/index.html?own=1'`,
};

async function targets() {
  try { return (await (await fetch(`http://127.0.0.1:${app.D}/json/list`)).json()).filter((t) => t.type === 'page').length; } catch { return -1; }
}

try {
  log('모드', mode);
  log('창 출처', await app.ev('location.href'));
  log('page 대상 수(시작)', await targets());
  for (const [k, js] of Object.entries(navs)) {
    const h0 = heads.length;
    const c0 = conns;
    const ex = await app.ev(`(() => { setTimeout(() => { ${js} }, 0); return 'ok'; })()`);
    await sleep(1500);
    const where = await app.ev('location.href');
    const got = heads.slice(h0).map((h) => h.split('\r\n').filter((l, i) => i === 0 || /^(sec-fetch-(site|mode|dest)|referer|origin|via)/i.test(l)).join(' | '));
    log(`[${k}] 목적지 연결 ${conns - c0} · 창 ${where} · page ${await targets()}${ex === 'ok' ? '' : ' · 실행 ' + ex}`, got);
    if (!String(where).startsWith('http://tauri.localhost/')) {
      // 창이 밖으로 나갔으면 돌아온다
      await app.ev(`location.href = 'http://tauri.localhost/index.html'`);
      await sleep(1500);
    }
  }
  log('history.pushState 오류 이름', await app.ev('window.__err ?? null'));
  log('sendBeacon 반환', await app.ev('window.__r ?? null'));
  log('웹뷰 쿠키(widleak)', await app.ev(`document.cookie`));
  if (app.recorder) {
    const rows = await app.recorder.ev(`[...document.querySelectorAll('[data-flow]')].map((e) => e.textContent).filter((t) => t.includes('${D}'))`);
    log('프록시(앱 A) 기록 중 목적지 줄', rows);
  }
} finally {
  await app.close();
  if (app.recorder) await app.recorder.close();
  dest.close();
}
console.log('정리 확인: close() 통과(디버깅 포트·프록시 포트 닫힘, 임시 웹뷰 폴더 지움)');
