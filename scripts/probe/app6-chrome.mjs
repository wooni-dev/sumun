// [APP-6] 실측(E549, O31 실제 클라이언트): 이번 빌드 앱 + 헤드리스 Chrome(--proxy-bypass-list=<-loopback>)으로
//  ① 공개 이름 페이지(http://lvh.me:A/ — lvh.me는 127.0.0.1로 풀리는 공개 이름, 임시 settings의 allow로 열어 둠)의 fetch no-cors → 127.0.0.1:B
//     기본 Referer·no-referrer 둘 다 B 0건, 창 줄 private-net
//  ② 로컬 페이지(http://localhost:A/)의 같은 fetch(기본 Referer) → B 1건
//  ③ 주소창 http://127.0.0.1:B/typed → 1건  ④ curl -x → 1건
// 실행: cargo build 뒤 node scripts/probe/app6-chrome.mjs   (인터넷 DNS로 lvh.me를 푼다. 시스템 설정은 바꾸지 않는다)
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchDirect } from '../../test/app/_direct.mjs';
import { freePort, sleep, curl } from '../../test/core/_app.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const EXE = path.join(ROOT, 'target', 'debug', 'sumun.exe');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if (!existsSync(EXE)) throw new Error(`먼저 cargo build: ${EXE}`);

const hitsB = [];
const hitsA = [];
const b = http.createServer((req, res) => { hitsB.push(req.url); res.end('b'); });
const B = await freePort();
const a = http.createServer((req, res) => {
  hitsA.push(req.url);
  const p = new URL(req.url, 'http://x').searchParams.get('p');
  if (!p) return res.end('');
  res.writeHead(200, { 'content-type': 'text/html' });
  const noref = p === 'pub' ? `fetch('http://127.0.0.1:${B}/${p}-noref', { mode: 'no-cors', referrerPolicy: 'no-referrer' }).catch(() => {});` : '';
  res.end(`<!doctype html><script>
    fetch('http://127.0.0.1:${B}/${p}-ref', { mode: 'no-cors' }).catch(() => {});
    ${noref}
    setTimeout(() => fetch('/done?d=${p}'), 500);
  </script>`);
});
const A = await freePort();
await new Promise((r) => b.listen({ host: '127.0.0.1', port: B }, r));
await new Promise((r) => a.listen({ host: '127.0.0.1', port: A }, r));

const lad = mkdtempSync(path.join(os.tmpdir(), 'sumun-app6-lad-'));
mkdirSync(path.join(lad, 'sumun'));
writeFileSync(path.join(lad, 'sumun', 'settings.json'), JSON.stringify({ allow: ['lvh.me'] }));
process.env.LOCALAPPDATA = lad; // 앱(자식)만 이 값을 받는다 — 실제 설정 파일을 건드리지 않음
const app = await launchDirect(EXE);

async function chrome(url) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-app6-chrome-'));
  const c = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    `--proxy-server=127.0.0.1:${app.port}`, '--proxy-bypass-list=<-loopback>', url], { stdio: 'ignore' });
  await sleep(6000);
  spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(500);
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
}

let ok = true;
const say = (cond, msg) => { console.log(`${cond ? 'OK ' : 'NG '} ${msg}`); ok &&= cond; };
try {
  console.log(`상태: ${await app.state()}`);
  await chrome(`http://lvh.me:${A}/?p=pub`);
  await chrome(`http://localhost:${A}/?p=loc`);
  await chrome(`http://127.0.0.1:${B}/typed`);
  const c = await curl(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${B}/curl`]);
  await sleep(1000);
  const count = (u) => hitsB.filter((h) => h === u).length;
  say(hitsA.includes('/done?d=pub') && hitsA.includes('/done?d=loc'), `전제: 두 페이지가 열리고 스크립트가 돎 (A: ${JSON.stringify(hitsA)})`);
  say(count('/pub-ref') === 0 && count('/pub-noref') === 0, `① 공개 이름 페이지 → 127.0.0.1:B 0건 (B: ${JSON.stringify(hitsB)})`);
  const rows = await app.ev(`[...document.querySelectorAll('[data-flow]')].map((li) => li.textContent)`);
  const pn = rows.filter((t) => /\/pub-(no)?ref/.test(t));
  say(pn.length === 2 && pn.every((t) => t.includes('private-net')), `① 창 줄 private-net 2줄: ${JSON.stringify(pn)}`);
  say(count('/loc-ref') === 1, '② 로컬 페이지 → 1건');
  say(count('/typed') === 1, '③ 주소창 → 1건');
  say(c.code === '200' && count('/curl') === 1, `④ curl -x → ${c.code}, 1건`);
} finally {
  a.closeAllConnections(); a.close(); b.closeAllConnections(); b.close();
  await app.close();
  rmSync(lad, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
console.log(ok ? '결과: 모두 OK' : '결과: NG 있음');
process.exit(ok ? 0 : 1);
