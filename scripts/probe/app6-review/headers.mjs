// [APP-6 검토 에이전트] Chrome이 프록시에 보내는 요청 머리를 그대로 기록한다(해결 코드 아님, 사실 확인만).
// sumun 대신 Node 기록 프록시를 127.0.0.1에 열고, 헤드리스 Chrome(임시 user-data-dir)을 그 프록시로 띄운다.
// 프록시는 목적지에 연결하지 않는다: 평문 요청은 모두 여기서 답하고(evil.example 등 "공개 사이트" 흉내 포함), CONNECT는 기록 뒤 502.
// 사용: node scripts/probe/app6-review/headers.mjs [시나리오 이름…]   (없으면 전부)
// 결과: 표준 출력에 시나리오별 "메서드 대상 | 헤더(받은 대소문자·순서 그대로)".
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const TMP = path.join(os.tmpdir(), 'sumun-app6-review');
mkdirSync(TMP, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const B = 28123; // 대상 포트(실제 서버 없음 — 프록시가 답한다)

// 공격 페이지(evil.example, 프록시가 "공개 사이트"로 답함)
function evilHtml() {
  const t = (u, id) => `${u}${u.includes('?') ? '&' : '?'}id=${id}`;
  const fetches = [
    ['f-127', `http://127.0.0.1:${B}/`],
    ['f-v6', `http://[::1]:${B}/`],
    ['f-v6mapped', `http://[::ffff:127.0.0.1]:${B}/`],
    ['f-dec', `http://2130706433:${B}/`],
    ['f-hex', `http://0x7f000001:${B}/`],
    ['f-short', `http://127.1:${B}/`],
    ['f-oct', `http://0177.0.0.1:${B}/`],
    ['f-localhost', `http://localhost:${B}/`],
    ['f-sublocalhost', `http://a.localhost:${B}/`],
    ['f-192', `http://192.168.1.50:${B}/`],
    ['f-10', `http://10.0.0.5:${B}/`],
    ['f-0000', `http://0.0.0.0:${B}/`],
    ['f-rebindname', `http://rebind.example:${B}/`],
  ];
  return `<!doctype html><body><script>
  const B=${B};
  const go = async () => {
    ${fetches.map(([id, u]) => `fetch(${JSON.stringify(t(u, id))}, {mode:'no-cors'}).catch(()=>{});`).join('\n    ')}
    fetch('http://127.0.0.1:'+B+'/?id=f-noref', {mode:'no-cors', referrerPolicy:'no-referrer'}).catch(()=>{});
    fetch('http://192.168.1.50:'+B+'/?id=f-192-noref', {mode:'no-cors', referrerPolicy:'no-referrer'}).catch(()=>{});
    fetch('http://127.0.0.1:'+B+'/?id=f-post', {mode:'no-cors', method:'POST', body:'a=1', headers:{'content-type':'text/plain'}}).catch(()=>{});
    fetch('http://127.0.0.1:'+B+'/?id=f-post-noref', {mode:'no-cors', method:'POST', body:'a=1', referrerPolicy:'no-referrer'}).catch(()=>{});
    fetch('http://127.0.0.1:'+B+'/?id=f-cors-custom', {method:'PUT', headers:{'x-foo':'1'}}).catch(()=>{});
    fetch('http://192.168.1.50:'+B+'/?id=f-192-post', {mode:'no-cors', method:'POST', body:'a=1'}).catch(()=>{});
    fetch('/redir?to='+encodeURIComponent('http://127.0.0.1:'+B+'/?id=f-redirect'), {mode:'no-cors'}).catch(()=>{});
    navigator.sendBeacon('http://127.0.0.1:'+B+'/?id=beacon', 'x');
    new Image().src = 'http://127.0.0.1:'+B+'/?id=img';
    const s = document.createElement('script'); s.src='http://127.0.0.1:'+B+'/?id=script'; document.body.append(s);
    const fr = document.createElement('iframe'); fr.src='http://127.0.0.1:'+B+'/?id=iframe'; document.body.append(fr);
    // 샌드박스 iframe(Origin null)에서 POST
    const sb = document.createElement('iframe'); sb.sandbox='allow-scripts';
    sb.srcdoc = '<script>fetch("http://127.0.0.1:'+B+'/?id=sandbox-post",{mode:"no-cors",method:"POST",body:"x"});fetch("http://127.0.0.1:'+B+'/?id=sandbox-get",{mode:"no-cors"})<\\/script>';
    document.body.append(sb);
    // 폼 POST를 iframe으로(navigation)
    const tf = document.createElement('iframe'); tf.name='tf'; document.body.append(tf);
    const f = document.createElement('form'); f.method='POST'; f.target='tf'; f.action='http://127.0.0.1:'+B+'/?id=form-post';
    f.innerHTML='<input name=a value=1>'; document.body.append(f); f.submit();
    try { const ws = new WebSocket('ws://127.0.0.1:'+B+'/?id=ws'); ws.onerror=()=>{}; } catch(e) {}
    try { const ws2 = new WebSocket('ws://192.168.1.50:'+B+'/?id=ws192'); ws2.onerror=()=>{}; } catch(e) {}
    fetch('https://127.0.0.1:'+B+'/?id=https', {mode:'no-cors'}).catch(()=>{});
    setTimeout(()=>{ location.href = 'http://127.0.0.1:'+B+'/?id=top-nav'; }, 2500);
  };
  go();
  </script></body>`;
}

// 두 번째 공격 페이지: 표기 변형 × referrerPolicy no-referrer(출처 신호가 하나도 없는 요청이 생기는지)
function evil2Html() {
  const hosts = ['127.0.0.2', '[::ffff:127.0.0.1]', '[::ffff:192.168.1.1]', '[64:ff9b::7f00:1]', '[::127.0.0.1]', '[fe80::1]', '[fd00::1]', '100.100.100.100', '169.254.169.254', '172.16.0.1', 'LOCALHOST.', 'localhost.localdomain'];
  const lines = hosts.map((h, i) => `fetch('http://${h}:${B}/?id=n${i}-${encodeURIComponent(h)}', {mode:'no-cors', referrerPolicy:'no-referrer'}).catch(()=>{});`);
  return `<!doctype html><meta name="referrer" content="no-referrer"><script>${lines.join('\n')}
  new Image().src='http://192.168.1.1:${B}/?id=img192-meta-noref';
  try { new WebSocket('ws://localhost:${B}/?id=ws-localhost').onerror=()=>{}; } catch(e) {}
  try { new WebSocket('ws://[::1]:${B}/?id=ws-v6').onerror=()=>{}; } catch(e) {}
  </script>`;
}

// 로컬 개발 페이지(localhost:5173 → 127.0.0.1:8000, Y4)
const devHtml = (target) => `<!doctype html><script>
  fetch(${JSON.stringify(target + '?id=dev-get')}).catch(()=>{});
  fetch(${JSON.stringify(target + '?id=dev-post-json')}, {method:'POST', headers:{'content-type':'application/json'}, body:'{}'}).catch(()=>{});
  fetch(${JSON.stringify(target + '?id=dev-noref')}, {referrerPolicy:'no-referrer'}).catch(()=>{});
  new Image().src=${JSON.stringify(target + '?id=dev-img')};
  try { new WebSocket(${JSON.stringify(target.replace('http:', 'ws:') + '?id=dev-ws')}).onerror=()=>{}; } catch(e) {}
</script>`;

function startProxy(log) {
  const srv = net.createServer((k) => {
    let buf = Buffer.alloc(0);
    k.on('error', () => {});
    k.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0 || k._done) return;
      k._done = true;
      const head = buf.subarray(0, end).toString('latin1');
      const [line, ...hs] = head.split('\r\n');
      const [method, target] = line.split(' ');
      log.push({ method, target, headers: hs });
      if (method === 'CONNECT') return k.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      let u;
      try { u = new URL(target); } catch { return k.end('HTTP/1.1 400 Bad\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); }
      const send = (status, type, body, extra = '') =>
        k.end(`HTTP/1.1 ${status}\r\nContent-Type: ${type}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n${extra}Connection: close\r\n\r\n${body}`);
      if (u.hostname === 'evil2.example') return send('200 OK', 'text/html', evil2Html());
      if (u.hostname === 'evil.example') {
        if (u.pathname === '/redir') return send('302 Found', 'text/plain', '', `Location: ${u.searchParams.get('to')}\r\n`);
        return send('200 OK', 'text/html', evilHtml());
      }
      if (u.port === '5173') return send('200 OK', 'text/html', devHtml(`http://127.0.0.1:8000/`));
      if (u.hostname === '192.168.1.50' && u.port === '3000') return send('200 OK', 'text/html', devHtml(`http://127.0.0.1:8000/`));
      // 대상: CORS·사설망 프리플라이트를 모두 통과시키는 응답
      const cors = `Access-Control-Allow-Origin: ${'*'}\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Allow-Methods: *\r\nAccess-Control-Allow-Private-Network: true\r\n`;
      if (method === 'OPTIONS') return send('204 No Content', 'text/plain', '', cors);
      return send('200 OK', 'text/plain', 'ok', cors);
    });
  });
  return new Promise((r) => srv.listen({ host: '127.0.0.1', port: 0 }, () => r(srv)));
}

async function runChrome(port, url, extraFlags, waitMs = 7000) {
  const dir = path.join(TMP, `c-${crypto.randomBytes(3).toString('hex')}`);
  const c = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-features=OptimizationHints,MediaRouter', `--proxy-server=127.0.0.1:${port}`, ...extraFlags, url], { stdio: 'ignore' });
  await sleep(waitMs);
  spawnSync('taskkill.exe', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(800);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

const LOOP = ['--proxy-bypass-list=<-loopback>'];
const scenarios = {
  // 공개 사이트(이름) → 루프백·사설 IP. 루프백도 프록시로 보내게 <-loopback>
  evil: ['http://evil.example/', LOOP],
  evil2: ['http://evil2.example/', LOOP],
  // 같은 공격, 그러나 기본 우회 목록(루프백은 프록시를 안 거침 — 시스템 프록시 기본에 가까움 [추측])
  'evil-default-bypass': ['http://evil.example/', []],
  // Y4: localhost:5173 페이지 → 127.0.0.1:8000
  dev: ['http://localhost:5173/', LOOP],
  // LAN 개발 서버 페이지 → 127.0.0.1:8000
  lan: ['http://192.168.1.50:3000/', LOOP],
  // 주소창 직접 입력
  'typed-127': [`http://127.0.0.1:${B}/?id=typed`, LOOP],
  'typed-192': [`http://192.168.1.50:${B}/?id=typed192`, LOOP],
};

const want = process.argv.slice(2);
const names = want.length ? want : Object.keys(scenarios);
for (const name of names) {
  const log = [];
  const srv = await startProxy(log);
  const [url, flags] = scenarios[name];
  await runChrome(srv.address().port, url, flags);
  srv.close();
  console.log(`===== ${name} (${url}) — 요청 ${log.length}개 =====`);
  for (const r of log) {
    const pick = r.headers.filter((h) => /^(sec-fetch|origin|referer|host|upgrade|sec-websocket|access-control|proxy-|user-agent|sec-ch-ua$)/i.test(h));
    console.log(`${r.method} ${r.target}\n    ${pick.join('\n    ')}`);
  }
}
