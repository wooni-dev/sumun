// [PKG-7] 실측(E695, O31): 디버그 exe를 직접 켜 main 상태 글자(CDP)로 시작 때 시스템 프록시 판정 보강을 본다.
// ① 원시 TCP 서버(sumun 아님)가 [::1]:q만 들음 + 흉내 "localhost:q" → "sumun이 아닌" 경고(F5·F4 — 전에는 STALE 오진)
// ② 원시 서버가 127.0.0.1:q + 흉내 "http=127.0.0.1:9 https=127.0.0.1:q"(공백 구분) → 같은 경고(F6)
// ③ 다른 sumun이 q를 들음 + 흉내 "127.0.0.1:q" → 시스템 프록시 경고 없음, curl -x 127.0.0.1:q로 목적지 200(실제 클라이언트)
// 시스템 프록시·레지스트리는 쓰지 않는다(SUMUN_TEST_SYSPROXY 흉내). 실행: node scripts/probe/pkg7/foreign.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, sleep, connectResult, rawServer, ok, curl } from '../../../test/core/_app.mjs';

async function cdpState(D) {
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const t = await waitFor(async () => (await pages()).find((p) => p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html')), 20000, 'main 창');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const read = () => new Promise((r) => {
    const id = ++seq;
    const to = setTimeout(() => { pending.delete(id); r(null); }, 10000);
    pending.set(id, (j) => { clearTimeout(to); r(j.result?.result?.value ?? null); });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: 'document.querySelector("[data-proxy-state]")?.textContent ?? null', returnByValue: true } }));
  });
  return { read, close: () => { try { ws.close(); } catch {} } };
}

// sysproxy 흉내로 디버그 앱을 켜고 main 상태 글자를 읽는다
async function run(exe, sysproxy) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg7-probe-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir, SUMUN_TEST_SYSPROXY: path.join(dir, 'sysproxy.json') };
  writeFileSync(env.SUMUN_TEST_SYSPROXY, JSON.stringify(sysproxy), 'utf8');
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  let cdp;
  try {
    cdp = await cdpState(D);
    await waitFor(async () => /켜짐|꺼짐/.test(String((await cdp.read()) ?? '')), 20000, 'main 상태');
    await sleep(1000);
    return String(await cdp.read());
  } finally {
    cdp?.close();
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, '포트 닫힘');
    await sleep(1000);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

// q를 듣는 다른 sumun(흉내 시스템 프록시 꺼짐, 디버깅 포트 없음)
async function sumunHolder(exe, q) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg7-holder-'));
  const f = path.join(dir, 'sysproxy.json');
  writeFileSync(f, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 1 }), 'utf8');
  const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir, SUMUN_TEST_SYSPROXY: f };
  delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
  const child = spawn(exe, [`--port=${q}`], { env, stdio: 'ignore' });
  await waitFor(async () => (await connectResult('127.0.0.1', q)) === 'connected' && (await connectResult('::1', q)) === 'connected', 30000, '다른 sumun이 q를 들음');
  return {
    async close() {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await waitFor(async () => (await connectResult('127.0.0.1', q)) !== 'connected', 30000, '다른 sumun 포트 닫힘');
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

const FOREIGN = 'sumun이 아닌 프로그램이 받는';
const exe = build();
const results = {};
// ①
{
  const q = await freePort();
  const h = await rawServer('::1', q, () => ok('not-sumun-v6'));
  try {
    const s = await run(exe, { ProxyEnable: 1, ProxyServer: `localhost:${q}`, AutoConfigURL: '', flags: 3 });
    results.v6only = { q, state: s, ok: s.includes(FOREIGN) && !s.includes('아무도 받지 않는') };
  } finally {
    await h.close();
  }
}
// ②
{
  const q = await freePort();
  const h = await rawServer('127.0.0.1', q, () => ok('not-sumun'));
  try {
    const s = await run(exe, { ProxyEnable: 1, ProxyServer: `http=127.0.0.1:9 https=127.0.0.1:${q}`, AutoConfigURL: '', flags: 3 });
    results.spaceList = { q, state: s, ok: s.includes(FOREIGN) };
  } finally {
    await h.close();
  }
}
// ③
{
  const q = await freePort();
  const dest = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('dest-ok')); });
  await new Promise((r) => dest.listen(0, '127.0.0.1', r));
  const h = await sumunHolder(exe, q);
  try {
    const s = await run(exe, { ProxyEnable: 1, ProxyServer: `127.0.0.1:${q}`, AutoConfigURL: '', flags: 3 });
    const c = (await curl(['-x', `http://127.0.0.1:${q}`, `http://127.0.0.1:${dest.address().port}/pkg7`])).code;
    results.otherSumun = { q, state: s, curl: c, ok: !s.includes('시스템 프록시') && c === '200' };
  } finally {
    await h.close();
    dest.close();
  }
}

console.log(JSON.stringify(results, null, 1));
const all = Object.values(results).every((r) => r.ok);
console.log(all ? '결과: 모두 OK' : '결과: 다름 있음');
process.exit(all ? 0 : 1);
