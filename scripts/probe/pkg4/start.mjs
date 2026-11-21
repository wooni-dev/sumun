// [PKG-4] 실측(E680, O31): 디버그 exe를 직접 켜 main 상태 글자(CDP)로 시작 때 시스템 프록시 경고를 본다.
// ① 실제 레지스트리(흉내 없음) — 이 PC는 자동 감지만이라 경고 없음, curl -x로 목적지 200
// ② 흉내: ProxyServer "127.1:P"(K18 줄인 꼴)이고 P를 다른 프로그램이 쥠 → "꺼짐" + 포트를 남이 쓴다는 경고(K31)
// ③ 흉내: ProxyEnable 0 + AutoConfigURL "http://localhost:Q/proxy.pac"(K20), Q는 아무도 안 들음 → "켜짐" + 아무도 받지 않는다는 경고(K28)
// 시스템 프록시·레지스트리는 쓰지 않는다. 실행: node scripts/probe/pkg4/start.mjs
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

async function run(exe, { port, sysproxy, during }) {
  port ??= await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg4-probe-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir };
  delete env.SUMUN_TEST_SYSPROXY;
  if (sysproxy) {
    env.SUMUN_TEST_SYSPROXY = path.join(dir, 'sysproxy.json');
    writeFileSync(env.SUMUN_TEST_SYSPROXY, JSON.stringify(sysproxy), 'utf8');
  }
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  let cdp;
  try {
    cdp = await cdpState(D);
    await waitFor(async () => /켜짐|꺼짐/.test(String((await cdp.read()) ?? '')), 20000, 'main 상태');
    await sleep(1000);
    const state = String(await cdp.read());
    const extra = during ? await during(port) : undefined;
    return { port, state, extra };
  } finally {
    cdp?.close();
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected', 30000, '디버깅 포트 닫힘');
    await sleep(1000);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

const exe = build();
const results = {};
// ①
const dest = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('dest-ok')); });
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
try {
  const r1 = await run(exe, { during: async (p) => (await curl(['-x', `http://127.0.0.1:${p}`, `http://127.0.0.1:${dest.address().port}/pkg4`])).code });
  results.real = { state: r1.state, curl: r1.extra, ok: r1.state.includes('켜짐') && !r1.state.includes('시스템 프록시') && r1.extra === '200' };
} finally {
  dest.close();
}
// ②
const P = await freePort();
const holder = await rawServer('127.0.0.1', P, () => ok('not-sumun'));
try {
  const r2 = await run(exe, { port: P, sysproxy: { ProxyEnable: 1, ProxyServer: `127.1:${P}`, AutoConfigURL: '', flags: 3 } });
  results.held = { state: r2.state, ok: r2.state.includes('꺼짐') && r2.state.includes('시스템 프록시가 이 포트를 가리키는데 다른 프로그램이') };
} finally {
  await holder.close();
}
// ③
const Q = await freePort();
const r3 = await run(exe, { sysproxy: { ProxyEnable: 0, ProxyServer: '', AutoConfigURL: `http://localhost:${Q}/proxy.pac`, flags: 1 } });
results.stale = { Q, state: r3.state, ok: r3.state.includes('켜짐') && r3.state.includes('아무도 받지 않는') };

console.log(JSON.stringify(results, null, 1));
const all = Object.values(results).every((r) => r.ok);
console.log(all ? '결과: 모두 OK' : '결과: 다름 있음');
process.exit(all ? 0 : 1);
