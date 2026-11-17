// [WID-2 실측] 실제 sumun 트레이를 실제 Windows 알림 영역에서 읽고 누른다(E589 — O31, 결정 WJ13 (나) 한 번; E590 [탐색]).
// 실행: node scripts/probe/wid2/tray-real.mjs   (다른 sumun이 켜져 있지 않을 때 — 알림 영역에서 'sumun' 단추를 이름으로 찾는다)
// 앱은 직접 켠다(임시 웹뷰 폴더, 원격 디버깅으로 main 상태 글자를 읽음). 목적지는 127.0.0.1 node http. 바깥 인터넷 없음.
// 실제 마우스 커서를 알림 영역으로 옮겨 누른다 — 실행 중에는 마우스를 건드리지 않는다.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, freePort, waitFor, sleep, curl, connectResult } from '../../../test/core/_app.mjs';
import { attach } from '../../../test/wid/_nav.mjs';

const PS1 = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tray.ps1');
const ps = (...args) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1, ...args], { encoding: 'utf8' });
  try { return JSON.parse(r.stdout.trim()); } catch { return { raw: r.stdout.trim(), err: r.stderr.trim().slice(0, 300) }; }
};
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const alive = (pid) => spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid));

async function start(exe) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2-real-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const t = await waitFor(async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).find((p) => p.type === 'page'); } catch { return null; } }, 30000, 'main page');
  const m = await attach(t);
  await waitFor(async () => String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('켜짐'), 20000, '켜짐');
  return { port, D, dir, child, m, state: () => m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""') };
}
async function finish(a) {
  a.m.close();
  spawnSync('taskkill.exe', ['/PID', String(a.child.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1500);
  rmSync(a.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
const tip = async (want, ms = 2000) => { let last = null; try { await waitFor(async () => { last = ps('-Do', 'read'); return String(last?.name ?? '').includes(want); }, ms, want); return { ok: true, last }; } catch { return { ok: false, last }; } };

const exe = build();
const seen = [];
const dest = http.createServer((req, res) => { seen.push(req.url); res.end('ok'); });
await new Promise((r) => dest.listen(0, '127.0.0.1', r));
const u = (p) => `http://127.0.0.1:${dest.address().port}${p}`;
let a = await start(exe);
try {
  const pid = a.child.pid;
  const r0 = await tip('기록 중 · 0건', 5000);
  check('시작 툴팁 "sumun · 기록 중 · 0건"', r0.ok, r0.last);
  console.log(`E590 [탐색] 아이콘 자리\t${r0.last?.where ?? '못 찾음'} (숨긴 아이콘 펼침: ${r0.last?.opened})`);
  for (const p of ['/one', '/two']) await curl(['-x', `http://127.0.0.1:${a.port}`, u(p)]);
  const t0 = Date.now();
  const r1 = await tip('기록 중 · 2건', 2000);
  check('curl 2건 뒤 2초 안에 "· 2건"', r1.ok, { ms: Date.now() - t0, last: r1.last });
  // 실제 오른쪽 클릭 → 메뉴 "기록 멈춤"(첫 항목). 메뉴 항목은 UIA에 보이지 않아 실제 키보드(아래·Enter)로 고른다(menu-debug.mjs)
  check('오른쪽 클릭', ps('-Do', 'click', '-Button', 'right').found === true, '');
  const mn = ps('-Do', 'key', '-Index', '0');
  check('메뉴 "기록 멈춤" 누름', mn.menu === true, mn);
  let st = '';
  try { await waitFor(async () => (st = String(await a.state())).includes('기록 멈춤'), 2000, 'main 기록 멈춤'); } catch {}
  check('2초 안에 main 상태 글자 "기록 멈춤"', st.includes('기록 멈춤'), st);
  const r2 = await tip('기록 멈춤 · 2건', 2000);
  check('2초 안에 툴팁 "기록 멈춤 · 2건"', r2.ok, r2.last);
  await curl(['-x', `http://127.0.0.1:${a.port}`, u('/paused')]);
  await sleep(1500);
  const r3 = ps('-Do', 'read');
  check('멈춤 중 curl 뒤 건수 그대로(중계는 됨)', String(r3.name).includes('· 2건') && seen.includes('/paused'), { tip: r3.name, seen });
  ps('-Do', 'click', '-Button', 'right');
  const mn2 = ps('-Do', 'key', '-Index', '0');
  check('메뉴 "기록 다시 시작" 누름', mn2.menu === true, mn2);
  const r4 = await tip('기록 중 · 2건', 2000);
  check('툴팁 "기록 중"으로', r4.ok, r4.last);
  // main 닫기 → 숨김, 실제 왼쪽 클릭 → 다시 보임. 창이 보이는지는 user32(IsWindowVisible)로 본다 — 웹뷰 visibilityState는 창을 숨겨도 visible이었다(첫 실행)
  const vis = () => ps('-Do', 'visible', '-ProcId', String(pid)).visible;
  ps('-Do', 'close', '-ProcId', String(pid));
  let hid = false;
  try { await waitFor(async () => vis() === false, 5000, 'hidden'); hid = true; } catch {}
  await sleep(1000);
  check('main 닫기 → 숨김, 프로세스 그대로', hid && alive(pid), { hid, alive: alive(pid) });
  ps('-Do', 'click', '-Button', 'left');
  let shown = false;
  try { await waitFor(async () => vis() === true, 5000, 'visible'); shown = true; } catch {}
  check('실제 왼쪽 클릭 → main 다시 보임', shown, shown);
  // 종료
  ps('-Do', 'click', '-Button', 'right');
  const mn3 = ps('-Do', 'key', '-Index', '2');
  check('메뉴 "종료" 누름', mn3.menu === true, mn3);
  const t1 = Date.now();
  let gone = false;
  try { await waitFor(async () => !alive(pid) && (await connectResult('127.0.0.1', a.port)) !== 'connected' && (await connectResult('::1', a.port)) !== 'connected', 5000, '종료'); gone = true; } catch {}
  check('5초 안에 sumun.exe 0·127.0.0.1·[::1] 포트 닫힘', gone, { ms: Date.now() - t1, alive: alive(pid), v4: await connectResult('127.0.0.1', a.port), v6: await connectResult('::1', a.port) });
  const r5 = ps('-Do', 'read');
  console.log(`E590 [탐색] 종료 뒤 알림 영역 sumun 단추\t${JSON.stringify(r5)}`);
} finally {
  await finish(a);
}
// E590 [탐색]: 강제 아님 taskkill(WM_CLOSE) 뒤
a = await start(exe);
try {
  const pid = a.child.pid;
  await tip('기록 중', 5000);
  spawnSync('taskkill.exe', ['/PID', String(pid)], { stdio: 'ignore' });
  await sleep(4000);
  console.log(`E590 [탐색] taskkill(강제 아님) 4초 뒤\t${JSON.stringify({ alive: alive(pid), port: await connectResult('127.0.0.1', a.port), tray: ps('-Do', 'read'), visible: ps('-Do', 'visible', '-ProcId', String(pid)).visible })}`);
} finally {
  await finish(a);
  dest.close();
}
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? `결과: NG ${bad.length}개 — ${bad.map((b) => b.name).join(', ')}` : '결과: 모두 OK');
