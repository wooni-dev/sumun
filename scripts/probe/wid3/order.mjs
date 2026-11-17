// [WID-3] 구현 전 실측(E591 [탐색]): 위젯 창(두 번째 웹뷰)이 생기면 기존 앱 테스트 도우미가 어느 창에 붙는가.
// - 저장소의 추적 파일을 임시 폴더로 복사하고, src/app.rs에 위젯 창 하나(ui/widget.html, 제목 "sumun 위젯")만 더해 빌드한다.
//   저장소의 제품 코드는 바꾸지 않는다. 빌드 산출물은 %LOCALAPPDATA%\Temp\sumun-wid3-order\ 아래, 끝나면 지운다(keep 인자면 남김).
// - ① 직접 실행 + 원격 디버깅: /json/list의 page 대상 순서(첫 page가 main인가)를 실행마다 잰다.
//   그리고 test/app/_direct.mjs launchDirect(첫 page에 붙어 [data-proxy-state] 켜짐을 기다림)가 성공하는지.
// - ② WebDriver(test/core/_app.mjs launchApp): 세션이 붙은 문서의 제목·주소, [data-proxy-state] 글자.
// 실제 마우스·키보드 입력은 보내지 않는다.
// 실행: node scripts/probe/wid3/order.mjs [횟수=5] [keep]
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, sleep, connectResult, launchApp } from '../../../test/core/_app.mjs';
import { launchDirect } from '../../../test/app/_direct.mjs';

const N = Number(process.argv[2] ?? 5);
const KEEP = process.argv.includes('keep');
const BASE = path.join(process.env.LOCALAPPDATA, 'Temp', 'sumun-wid3-order');
const SRC = path.join(BASE, 'src-copy');
const TARGET = path.join(BASE, 'target');
const CARGO = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');

function prepare() {
  rmSync(SRC, { recursive: true, force: true });
  mkdirSync(SRC, { recursive: true });
  const files = execFileSync('git', ['ls-files', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'tauri.conf.json', 'capabilities', 'icons', 'src', 'ui'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    mkdirSync(path.dirname(path.join(SRC, f)), { recursive: true });
    cpSync(path.join(ROOT, f), path.join(SRC, f));
  }
  // 위젯 창 하나(main 다음에 만듦). 이동 처리기·요청 차단은 main과 같게
  const app = path.join(SRC, 'src', 'app.rs');
  const anchor = 'crate::app_nav::block_outside_requests(&main)?;';
  const s = readFileSync(app, 'utf8');
  if (!s.includes(anchor)) throw new Error('app.rs 기준 줄을 못 찾음');
  const widget = `${anchor}
            let widget = WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("widget.html".into()))
                .title("sumun 위젯")
                .inner_size(280.0, 160.0)
                .always_on_top(true)
                .focusable(false)
                .focused(false)
                .on_navigation(own_page)
                .build()?;
            crate::app_nav::block_outside_requests(&widget)?;`;
  writeFileSync(app, s.replace(anchor, widget));
  writeFileSync(path.join(SRC, 'ui', 'widget.html'), '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>sumun 위젯</title></head><body><p data-widget-probe>widget</p></body></html>\n');
}

function buildCopy() {
  const t = Date.now();
  const r = spawnSync(CARGO, ['build', '--offline', '--target-dir', TARGET], { cwd: SRC, encoding: 'utf8' });
  if (r.status !== 0) { console.log(r.stderr.split('\n').slice(-30).join('\n')); throw new Error('빌드 실패'); }
  console.log(`빌드 ${Math.round((Date.now() - t) / 1000)}초`);
  return path.join(TARGET, 'debug', 'sumun.exe');
}

// ① /json/list 순서: 두 page가 모두 보일 때 순서와, 첫 page가 처음 나타났을 때 그것이 무엇인가
async function listOrder(exe) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid3-order-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page').map((t) => t.url.replace(/^http:\/\/tauri\.localhost/, '')); } catch { return []; } };
  const kind = (u) => (u.includes('widget.html') ? 'widget' : 'main');
  try {
    const firstSeen = await waitFor(async () => { const p = await pages(); return p.length ? p.map(kind) : null; }, 30000, 'page 대상');
    const both = await waitFor(async () => { const p = await pages(); return p.length >= 2 ? p.map(kind) : null; }, 30000, 'page 대상 2개');
    await sleep(2000);
    const later = (await pages()).map(kind);
    return { firstSeen, both, later };
  } finally {
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected', 30000, '디버깅 포트 닫힘');
    await sleep(1000);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

async function direct(exe) {
  try {
    const app = await launchDirect(exe);
    const where = await app.ev('document.title + " | " + location.pathname');
    await app.close();
    return `성공(${where})`;
  } catch (e) {
    return `실패: ${String(e.message).slice(0, 120)}`;
  }
}

async function driver(exe) {
  const port = await freePort();
  let app;
  try {
    app = await launchApp(exe, String(port));
    const where = await app.script('return document.title + " | " + location.pathname;');
    const st = await waitFor(async () => { const s = await app.state(); return s && s.startsWith('켜짐') ? s : null; }, 20000, '[data-proxy-state] 켜짐').catch((e) => `없음(${e.message})`);
    return `${where} · 상태 ${String(st).slice(0, 40)}`;
  } catch (e) {
    return `실패: ${String(e.message).slice(0, 120)}`;
  } finally {
    if (app) await app.close();
  }
}

prepare();
const exe = buildCopy();
try {
  for (let i = 1; i <= N; i++) console.log(`① 목록 ${i}: ${JSON.stringify(await listOrder(exe))}`);
  for (let i = 1; i <= N; i++) console.log(`① launchDirect ${i}: ${await direct(exe)}`);
  for (let i = 1; i <= Math.min(N, 3); i++) console.log(`② launchApp ${i}: ${await driver(exe)}`);
} finally {
  const left = spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq sumun.exe', '/NH'], { encoding: 'utf8' }).stdout.trim();
  console.log(`끝난 뒤 sumun.exe: ${left.includes('sumun.exe') ? left : '0개'}`);
  if (!KEEP) { rmSync(BASE, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); console.log(`지움: ${BASE} → ${existsSync(BASE) ? '남음' : '없음'}`); }
}
