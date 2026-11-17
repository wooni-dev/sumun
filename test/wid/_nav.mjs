// [WID-1] 창 안 이동 시험 도우미: 앱 직접 실행(원격 디버깅·임시 웹뷰 폴더)과 CDP 붙기, 연결·요청 머리를 따로 세는 원시 TCP 목적지.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { freePort, waitFor, sleep, connectResult } from '../core/_app.mjs';

// CDP 대상 하나에 붙는다. ev = 식 계산(예외면 '예외: …', 10초 넘으면 '시간 초과'), send = CDP 명령 그대로
export async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const send = (method, params = {}) => new Promise((r) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); r({ error: '시간 초과' }); }, 10000);
    pending.set(id, (j) => { clearTimeout(t); r(j); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const j = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (j.error) return typeof j.error === 'string' ? j.error : `오류: ${JSON.stringify(j.error)}`;
    return j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? ''}` : j.result?.result?.value;
  };
  return { ev, send, close: () => { try { ws.close(); } catch {} } };
}

// 앱을 직접 켠다(프록시 포트 port, 원격 디버깅 D). extraArgs는 웹뷰 인자에 덧붙인다(예: 웹뷰 프록시)
export async function launch(exe, { extraArgs = '' } = {}) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid1-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}${extraArgs ? ` ${extraArgs}` : ''}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  let m = null;
  const app = {
    port, D, pages,
    async close() {
      m?.close();
      kill(false);
      await sleep(3000);
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
  try {
    const t = await waitFor(async () => (await pages()).find((p) => p.url.startsWith('http://tauri.localhost/')), 30000, 'main 창(page 대상)');
    m = await attach(t);
    await waitFor(async () => String((await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')) ?? '').includes('켜짐'), 20000, 'main [data-proxy-state] 켜짐');
  } catch (e) {
    await app.close();
    throw e;
  }
  app.main = m;
  return app;
}

// 원시 TCP 목적지: 연결 수와 요청 머리(첫 줄)를 따로 센다. redirect를 주면 302로 그 주소에 보낸다
export async function counter({ redirect = null } = {}) {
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
      if (i < 0 || k.done) return;
      k.done = true;
      heads.push(buf.slice(0, i));
      if (redirect) k.end(`HTTP/1.1 302 Found\r\nLocation: ${redirect}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
      else k.end('HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok');
    });
    k.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // 닫을 때 웹뷰가 열어 둔 빈 연결도 끊는다(그대로 두면 server.close가 약 2분 기다린다)
  return { port: server.address().port, heads, conns: () => conns, close: () => new Promise((r) => { for (const k of socks) k.destroy(); server.close(r); }) };
}

// 창에서 js를 다음 틱에 실행하고 ms 기다린 뒤, 창이 자기 화면을 벗어났으면 되돌린다. 창 출처를 돌려준다
export async function runNav(m, js, ms = 1200) {
  await m.ev(`(() => { setTimeout(() => { ${js} }, 0); return 'ok'; })()`);
  await sleep(ms);
  const origin = await m.ev('location.origin');
  if (origin !== 'http://tauri.localhost') {
    await m.send('Page.navigate', { url: 'http://tauri.localhost/index.html' });
    await sleep(1500);
  }
  return origin;
}

export const mainRows = (m) => m.ev(`[...document.querySelectorAll('[data-flow]')].map((e) => e.textContent)`);
