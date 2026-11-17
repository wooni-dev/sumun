// [WID-3 실측] 실제 sumun의 위젯을 실제 마우스·트레이로 다룬다(E594 — O31, E595 [탐색]).
// 실행: node scripts/probe/wid3/real.mjs   (다른 sumun이 켜져 있지 않을 때, 실행 중에는 마우스·키보드를 건드리지 않는다)
// - 실제 마우스: 위젯 본문 클릭(앞 창 그대로) → 위젯 끌기 띠 끌기(위치 바뀜 = 실제 마우스가 위젯에 닿는다는 긍정 전제, 앞 창 그대로).
//   main은 클릭하지 않는다 — 다른 프로그램 창 뒤에 있으면 클릭이 사용자 창에 떨어진다(4c4c9bd 판본에서 뺌, 실행 전).
// - 위젯 WM_CLOSE → 숨김 → 실제 트레이 오른쪽 클릭 + 메뉴 셋째 "위젯 보이기/숨기기" → 다시 보임·앞 창이 위젯 아님 → 메뉴 넷째 "종료".
// - 키 입력은 트레이 메뉴(이번 sumun의 #32768 메뉴가 열려 있을 때만 — menu.ps1)에만 보낸다. 다른 프로그램에 글자를 보내지 않는다.
// 앱은 직접 켠다(임시 웹뷰 폴더, 원격 디버깅). 바깥 인터넷 없음.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, freePort, waitFor, sleep, connectResult } from '../../../test/core/_app.mjs';
import { wins, byTitle, EX } from '../../../test/wid/_win.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const runPs = (file, args) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8' }).stdout.trim();
const win3 = (...a) => runPs(path.join(HERE, '..', 'wid3-review', 'win3.ps1'), a);
const tray = (...a) => { try { return JSON.parse(runPs(path.join(HERE, '..', 'wid2', 'tray.ps1'), a)); } catch { return {}; } };
// 숨겨진 아이콘 창은 0.9초(tray.ps1 기다림)보다 늦게 열릴 수 있다 [확인됨: 84fa0e5 판본 첫 실행 found:false] — 못 찾으면 1.5초 뒤 한 번 더(이미 열린 창에서 찾음)
const trayClick = async (button) => { let r = tray('-Do', 'click', '-Button', button); if (r.found !== true) { await sleep(1500); r = { ...tray('-Do', 'click', '-Button', button), retried: true }; } return r; };
const menu = (pid, index) => { try { return JSON.parse(runPs(path.join(HERE, 'menu.ps1'), ['-ProcId', String(pid), '-Index', String(index)])); } catch { return {}; } };
const alive = (pid) => spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };

const exe = build();
const port = await freePort();
let D = await freePort();
while (D === port) D = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid3-real-'));
const child = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
const pid = child.pid;
try {
  const info0 = await waitFor(async () => { const i = wins(pid); return byTitle(i, 'sumun 위젯')?.visible && byTitle(i, 'sumun')?.visible ? i : null; }, 30000, '위젯·main 보임');
  await sleep(1500);
  let i = wins(pid);
  let w = byTitle(i, 'sumun 위젯');
  const m = byTitle(i, 'sumun');
  console.log(`E595 [탐색] 위젯 스타일·자리\t${JSON.stringify({ appwindow: !!(w.ex & EX.APPWINDOW), toolwindow: !!(w.ex & EX.TOOLWINDOW), topmost: !!(w.ex & EX.TOPMOST), noactivate: !!(w.ex & EX.NOACTIVATE), rect: [w.x, w.y, w.w, w.h], work: w.wa, mainRect: [m.x, m.y, m.w, m.h], startFgIsWidget: info0.fg === w.hwnd })}`);
  // main 창은 다른 프로그램 창 뒤에 있을 수 있어 클릭하지 않는다(클릭이 사용자 창에 떨어지지 않게). 위젯은 늘 위라 그 사각형 안은 위젯이 받는다.
  // ① 위젯 본문 실제 클릭 → 앞 창 그대로(클릭 전과 같고 위젯 아님)
  const fg0 = wins(pid).fg;
  win3('-Action', 'click', '-X', String(w.x + Math.round(w.w / 2)), '-Y', String(w.y + Math.round(w.h * 0.7)));
  await sleep(600);
  i = wins(pid);
  check('위젯 본문 실제 클릭 → 앞 창 그대로(위젯 아님)', i.fg === fg0 && i.fg !== w.hwnd, { before: fg0, fg: i.fg, widget: w.hwnd });
  // ② 끌기 띠(위젯 위쪽) 실제 끌기 → 위치 바뀜(긍정 전제 — 실제 마우스가 위젯에 닿음), 앞 창 그대로
  const before = [w.x, w.y];
  win3('-Action', 'drag', '-X', String(w.x + Math.round(w.w / 2)), '-Y', String(w.y + 14), '-DX', '-120', '-DY', '-80');
  await sleep(800);
  i = wins(pid);
  w = byTitle(i, 'sumun 위젯');
  check('끌기 띠 실제 끌기 → 위젯이 옮겨짐(긍정 전제), 앞 창 그대로', (w.x !== before[0] || w.y !== before[1]) && i.fg === fg0, { before, after: [w.x, w.y], fg: i.fg, fg0 });
  // ③ 위젯 닫기 → 숨김 → 실제 트레이 메뉴 "위젯 보이기/숨기기"(셋째) → 다시 보임
  wins(pid, 'sumun 위젯');
  let hid = false;
  try { await waitFor(async () => byTitle(wins(pid), 'sumun 위젯')?.visible === false, 5000, '위젯 숨김'); hid = true; } catch {}
  check('위젯 WM_CLOSE → 숨김, 프로세스 그대로', hid && alive(pid), { hid, alive: alive(pid) });
  const c1 = await trayClick('right');
  check('트레이 실제 오른쪽 클릭', c1.found === true, c1);
  const k1 = menu(pid, 2);
  check('메뉴 셋째 "위젯 보이기/숨기기"(이번 sumun 메뉴일 때만 키)', k1.menu === true, k1);
  let shown = false;
  try { await waitFor(async () => byTitle(wins(pid), 'sumun 위젯')?.visible === true, 5000, '위젯 다시 보임'); shown = true; } catch {}
  await sleep(500);
  i = wins(pid);
  w = byTitle(i, 'sumun 위젯');
  check('위젯 다시 보임, 앞 창이 위젯 아님', shown && i.fg !== w.hwnd, { shown, fg: i.fg, widget: w?.hwnd, fgTitle: i.wins.find((x) => x.hwnd === i.fg)?.title ?? '(다른 프로그램)' });
  // ④ 트레이 "종료"(넷째) → 5초 안에 프로세스 0·포트 닫힘
  const c2 = await trayClick('right');
  check('트레이 실제 오른쪽 클릭(종료용)', c2.found === true, c2);
  const k2 = menu(pid, 3);
  check('메뉴 넷째 "종료"', k2.menu === true, k2);
  const t0 = Date.now();
  let gone = false;
  try { await waitFor(async () => !alive(pid) && (await connectResult('127.0.0.1', port)) !== 'connected' && (await connectResult('::1', port)) !== 'connected', 5000, '종료'); gone = true; } catch {}
  check('5초 안에 sumun.exe 0·127.0.0.1·[::1] 포트 닫힘', gone, { ms: Date.now() - t0, alive: alive(pid) });
} finally {
  spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  const left = spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq sumun.exe', '/NH'], { encoding: 'utf8' }).stdout;
  console.log(`끝난 뒤 sumun.exe: ${left.includes('sumun.exe') ? left.trim() : '0개'}`);
}
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? `결과: NG ${bad.length}개 — ${bad.map((b) => b.name).join(', ')}` : '결과: 모두 OK');
