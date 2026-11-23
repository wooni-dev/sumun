// [CORE-1] 실제 앱 테스트 도우미: 이번 실행에서 빌드한 sumun.exe를 tauri-driver(WebDriver)로 켜고 창 DOM을 읽는다.
// R2: 드라이버·네이티브 포트는 매번 20000~39999 무작위, close()가 끝난 뒤 그 포트와 앱 프로세스가 남지 않았는지 확인한다.
// 앱 인자는 `--port=<값>` 한 덩어리로 준다 — msedgedriver는 나눈 인자를 바꿔 넘긴다 [확인됨: scripts/probe/core1-webdriver.mjs].
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const TAURI_DRIVER = path.join(CARGO_BIN, 'tauri-driver.exe');
const EDGE_DRIVER = path.join(process.env.LOCALAPPDATA ?? '', 'sumun-dev', 'msedgedriver.exe');
// [INFRA-36] PKG 결정 12: 불러올 때의 LOCALAPPDATA(사용자 것). launchApp 때 이 값 그대로면 임시 폴더로 앱을 켠다
const USER_LAD = process.env.LOCALAPPDATA;
// W3C WebDriver 요소 참조 키 [확인됨: scripts/probe/core5-click.mjs]
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const CLOSE_WAIT = 30000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  assert.fail(`${ms}ms 안에 보이지 않음: ${what}`);
}

export function connectResult(host, port, ms = 1000) {
  return new Promise((res) => {
    const k = net.connect({ host, port });
    const t = setTimeout(() => { k.destroy(); res('timeout'); }, ms);
    k.on('connect', () => { clearTimeout(t); k.destroy(); res('connected'); });
    k.on('error', (e) => { clearTimeout(t); res(e.code); });
  });
}

// 20000~39999에서 127.0.0.1·::1 둘 다 비어 있는 포트
export async function freePort() {
  for (let i = 0; i < 50; i++) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    const ok = await Promise.all(['127.0.0.1', '::1'].map((host) => new Promise((res) => {
      const s = net.createServer();
      s.once('error', () => res(false));
      s.listen({ host, port: p, exclusive: true }, () => s.close(() => res(true)));
    })));
    if (ok.every(Boolean)) return p;
  }
  throw new Error('빈 포트를 찾지 못함');
}

// R30: 이번 실행의 cargo 출력에 나온 sumun 실행 파일만 쓴다. 한 번만 빌드한다
let built;
export function build() {
  if (!built) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let exe = null;
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun' && m.target.kind?.includes('bin') && m.executable) exe = m.executable;
    }
    built = { ok: r.status === 0 && !!exe, exe, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  assert.ok(built.ok, `빌드 성공(이번 실행에서 sumun 실행 파일) — ${built.detail}`);
  return built.exe;
}

// 지금 떠 있는 sumun.exe의 PID와 명령줄
function sumunProcs() {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='sumun.exe'" | ForEach-Object { "$($_.ProcessId)\`t$($_.CommandLine)" }`], { encoding: 'utf8' });
  return r.stdout.split(/\r?\n/).filter(Boolean).map((l) => { const i = l.indexOf('\t'); return { pid: Number(l.slice(0, i)), cmd: l.slice(i + 1) }; });
}

// 지금 떠 있는 sumun.exe의 PID 목록
function sumunPids() {
  return new Set(sumunProcs().map((p) => p.pid));
}

// [INFRA-18] 새로 생긴 sumun.exe 중 명령줄에 `--port=<portArg>`가 있는 것만 이 앱으로 본다 — 병렬 실행에서 다른 테스트가
// 같은 때 켠 앱의 PID가 섞여 close가 그 앱까지 기다리다 실패했다(progress.md INFRA-18 결함 기록). 하나도 못 고르면 예전처럼 새로 생긴 전부.
function newOwnPids(before, portArg) {
  const fresh = sumunProcs().filter((p) => !before.has(p.pid));
  const tok = `--port=${portArg}`;
  const own = fresh.filter((p) => p.cmd.split(/\s+/).some((t) => t.replace(/^"|"$/g, '') === tok));
  return (own.length ? own : fresh).map((p) => p.pid);
}

// 앱을 `--port=<portArg>`로 켠다. 창이 뜨고 WebDriver 세션이 생기면 돌려준다
// [INFRA-28] 세션 시작이 "session not created"(웹뷰 렌더러에 못 붙음 — 단언 전 환경 실패)로 실패하면 이번에 뜬 앱을 정리하고 한 번만 다시 켠다.
// 세션이 생긴 뒤 끊기는 경우는 다시 하지 않는다(테스트 도중 상태를 잃기 때문)
export async function launchApp(exe, portArg) {
  try {
    return await launchAppOnce(exe, portArg);
  } catch (e) {
    if (!e?.sessionNotCreated) throw e;
    await waitFor(async () => { const now = sumunPids(); return e.mine.every((p) => !now.has(p)); }, CLOSE_WAIT, '실패한 첫 시도의 sumun.exe 정리');
    return await launchAppOnce(exe, portArg);
  }
}

async function launchAppOnce(exe, portArg) {
  assert.ok(existsSync(TAURI_DRIVER), `전제: tauri-driver 설치됨 (${TAURI_DRIVER})`);
  assert.ok(existsSync(EDGE_DRIVER), `전제: msedgedriver 있음 (${EDGE_DRIVER})`);
  const w = await freePort();
  let n = await freePort();
  while (n === w) n = await freePort();
  // [INFRA-36] 앱은 tauri-driver의 환경을 물려받는다. 호출한 쪽이 LOCALAPPDATA를 바꿨으면(core4b 허용 목록 시험) 그 값, 아니면 새 임시 폴더
  const own = process.env.LOCALAPPDATA === USER_LAD;
  const dataDir = own ? mkdtempSync(path.join(os.tmpdir(), 'sumun-app-')) : process.env.LOCALAPPDATA;
  const dropDir = () => { if (own) try { rmSync(dataDir, { recursive: true, force: true }); } catch {} };
  const driver = spawn(TAURI_DRIVER, ['--port', String(w), '--native-port', String(n), '--native-driver', EDGE_DRIVER], { stdio: 'ignore', env: { ...process.env, LOCALAPPDATA: dataDir } });
  const base = `http://127.0.0.1:${w}`;
  await waitFor(async () => (await connectResult('127.0.0.1', w)) === 'connected', 10000, 'tauri-driver 대기 포트');
  const wd = async (method, p, body) => {
    const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`WebDriver ${method} ${p}: ${JSON.stringify(j.value).slice(0, 300)}`);
    return j.value;
  };
  // 이번에 켠 앱 하나만 정리 확인에 쓴다 — 같은 포트로 앱을 두 개 켜는 테스트(W11)가 있다
  const before = sumunPids();
  let sid;
  let mine = [];
  try {
    const s = await wd('POST', '/session',{ capabilities: { alwaysMatch: { browserName: 'wry', 'tauri:options': { application: exe, args: [`--port=${portArg}`] } } } });
    sid = s.sessionId;
    mine = newOwnPids(before, portArg);
    // [WID-6] 창이 둘(main·위젯)이라 세션이 위젯 창에 붙을 수 있다 — 주소가 widget.html이 아닌 창으로 전환한다(WID 보고서 결정 13)
    await waitFor(async () => {
      for (const h of await wd('GET', `/session/${sid}/window/handles`)) {
        await wd('POST', `/session/${sid}/window`, { handle: h });
        if (!String(await wd('GET', `/session/${sid}/url`)).includes('widget.html')) return true;
      }
      return false;
    }, 10000, 'main 창(widget.html이 아닌 창)으로 전환');
  } catch (e) {
    driver.kill();
    dropDir();
    if (!sid && /session not created/i.test(String(e?.message))) {
      // [INFRA-28] 이번 시도에서 뜬 sumun만 끈다(다른 테스트의 앱은 건드리지 않음)
      const left = newOwnPids(before, portArg);
      for (const p of left) spawnSync('taskkill.exe', ['/PID', String(p), '/T', '/F'], { stdio: 'ignore' });
      e.sessionNotCreated = true;
      e.mine = left;
    }
    throw e;
  }
  const app = {
    dataDir,
    script: (src) => wd('POST', `/session/${sid}/execute/sync`, { script: src, args: [] }),
    asyncScript: (src) => wd('POST', `/session/${sid}/execute/async`, { script: src, args: [] }),
    rows: () => app.script('return [...document.querySelectorAll("[data-flow]")].map((e) => e.textContent);'),
    state: () => app.script('const e = document.querySelector("[data-proxy-state]"); return e ? e.textContent : null;'),
    click: async (css) => {
      const el = await wd('POST', `/session/${sid}/element`, { using: 'css selector', value: css });
      await wd('POST', `/session/${sid}/element/${el[ELEMENT]}/click`, {});
    },
    // 끝낸 뒤 드라이버·네이티브 포트와 이 앱 프로세스가 남지 않았는지 확인한다(R2·W6)
    // [CORE-5] 기다림 5초 → 30초: 전체 npm test처럼 바쁠 때 5초 안에 닫히지 않았다 [확인됨: scripts/probe/core5-launch.mjs 7 6]
    close: async () => {
      try { await wd('DELETE', `/session/${sid}`); } catch {}
      driver.kill();
      await waitFor(async () => (await connectResult('127.0.0.1', w)) !== 'connected' && (await connectResult('127.0.0.1', n)) !== 'connected', CLOSE_WAIT, `드라이버 포트 ${w}·네이티브 포트 ${n} 닫힘`);
      await waitFor(async () => { const now = sumunPids(); return mine.every((p) => !now.has(p)); }, CLOSE_WAIT, `이번에 켠 sumun.exe(${mine.join(',')}, --port=${portArg}) 프로세스 없음`);
      dropDir(); // 웹뷰가 아직 잠가 둔 파일이 있으면 남을 수 있다(지우기 실패는 무시)
    },
  };
  return app;
}

// 실제 클라이언트 curl.exe (비동기 — 같은 프로세스의 서버가 응답해야 하므로)
export function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '15', '-o', '-', '-w', '\n%{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => {
      const i = out.lastIndexOf('\n');
      res({ code: out.slice(i + 1).trim(), body: out.slice(0, i) });
    });
  });
}

// 원시 HTTP 서버: 받은 요청을 세고, respond(path)가 돌려준 원문으로 답한다
export async function rawServer(host, port, respond) {
  const s = { port, requests: [], server: null };
  s.server = net.createServer((k) => {
    let buf = '';
    k.on('error', () => {});
    k.on('data', (d) => {
      buf += d.toString('latin1');
      const h = buf.indexOf('\r\n\r\n');
      if (h < 0) return;
      const first = buf.slice(0, buf.indexOf('\r\n'));
      s.requests.push(first);
      k.end(respond(first.split(' ')[1] ?? ''), 'latin1');
    });
  });
  await new Promise((r, j) => { s.server.once('error', j); s.server.listen({ host, port, exclusive: true }, r); });
  s.close = () => new Promise((r) => s.server.close(r));
  return s;
}

export const ok = (body) => `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body, 'latin1')}\r\nConnection: close\r\n\r\n${body}`;
