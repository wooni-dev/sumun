// [APP 보고서] O52 실행 증거: APP-T 흐름의 경로마다 실제 클라이언트(curl.exe·원시 TCP·Chrome)로 한 번씩 재고 창에 보이는 실제 값을 출력한다.
//  ① 평문 POST(CORE-T) → 200·목적지 1회, 창 줄
//  ② CONNECT 터널(CORE-T) → 200, 창 줄
//  ③ 기록 멈춤(CORE-T) → curl 200·줄 그대로, 다시 누르면 새 줄
//  ④ 상세 → 줄을 고르면 [data-detail]에 요청 헤더·응답 본문
//  ⑤ 호스트 필터 localhost → 걸린 줄만, 빈 값 → 전부
//  ⑥ 숨은 문자 U+202E 경로(원시 TCP) → 줄에 ⟨U+202E⟩, punycode 호스트(curl, .invalid라 502) → [유니코드 …] ⚠ 섞인 문자
//  ⑦ 표식 헤더(<img onerror>) → 상세에 글자로, 실행 요소 0, 멈춤 false
//  ⑧ gzip 응답 → 풀어 보기 버튼 → 푼 글자
//  ⑨ Chrome(--proxy-server) 다른 사이트 페이지의 출처 없는 요청 → 127.0.0.1로 가지 않음, 로컬 출처 요청·curl은 감, 창 줄에 private-net 안내
// 실행: node scripts/probe/app-report.mjs   (127.0.0.1·::1만 연다. 시스템 프록시·hosts·인증서 저장소는 바꾸지 않는다. 바깥 주소로 나가지 않는다)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { build, launchApp, freePort, waitFor, curl, sleep, rawServer, ok } from '../../test/core/_app.mjs';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const GZ = zlib.gzipSync(Buffer.from('unzipped-mark-report '.repeat(20)));
const EVIL = `<img src=x onerror="window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})">`;

const exe = build();
const seen = [];
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    seen.push({ url: req.url, via: req.headers.via, body });
    if (req.url === '/detail-mark') return res.end('body-mark-report');
    if (req.url === '/evil') { res.writeHead(200, { 'x-evil': EVIL }); return res.end('evil-body'); }
    if (req.url === '/gzip') { res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': GZ.length }); return res.end(GZ); }
    res.end(`dest:${req.url}`);
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;

function raw(port, bytes) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(bytes));
    setTimeout(() => k.destroy(), 5000);
  });
}
const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const shown = (s) => JSON.stringify(s).replace(/[\u0080-\uffff]/g, (c) => (/[\u0400-\u04ff\uac00-\ud7a3\u27e8\u27e9\u26a0\u2191\u2193\u2192]/.test(c) ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));

const P = await freePort();
const app = await launchApp(exe, String(P));
const x = `http://127.0.0.1:${P}`;
const row = async (pred, ms = 5000) => { let r = ''; await waitFor(async () => { r = (await app.rows()).find(pred) ?? ''; return r; }, ms, '줄').catch(() => {}); return r; };
const detail = () => app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : null;');
const pick = (needle) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)})); if (!e) return false; e.click(); return true;`);
const filterHost = (v) => app.script(`
  const i = document.querySelector('input[data-filter="host"]'); const b = document.querySelector('button[data-action="filter"]');
  if (!i || !b) return false;
  i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); b.click(); return true;`);
const paused = () => app.asyncScript('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("paused").then(done, (e) => done(String(e)));');
let chrome;
let dir;
const others = [];
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  console.log(`상태: ${await app.state()}`);
  // ①
  const r1 = await curl(['-x', x, '-H', 'Cookie: sid=report', '--data-binary', 'hello-sumun', `http://127.0.0.1:${D}/submit?x=1`]);
  const l1 = await row((t) => t.includes('/submit?x=1') && t.includes('응답'));
  check('① 평문 POST', r1.code === '200' && seen.filter((q) => q.url === '/submit?x=1').length === 1 && l1.includes('200'), `curl ${r1.code}, 목적지 ${seen.filter((q) => q.url === '/submit?x=1').length}번 via "${seen.find((q) => q.url === '/submit?x=1')?.via}", 창 "${l1}"`);
  // ②
  const r2 = await curl(['-x', x, '-p', `http://127.0.0.1:${D}/through-tunnel`]);
  const l2 = await row((t) => t.startsWith('CONNECT') && t.includes('↑'));
  check('② CONNECT 터널', r2.code === '200' && l2.includes(`127.0.0.1:${D}`), `curl -p ${r2.code}, 창 "${l2}"`);
  // ③
  await app.click('button[data-action="pause"]');
  await waitFor(async () => (await app.state()).includes('기록 멈춤'), 2000, '멈춤').catch(() => {});
  const st3 = await app.state();
  const n3 = (await app.rows()).length;
  const r3 = await curl(['-x', x, `http://127.0.0.1:${D}/paused`]);
  await sleep(1000);
  const n3b = (await app.rows()).length;
  await app.click('button[data-action="pause"]');
  await waitFor(async () => !(await app.state()).includes('기록 멈춤'), 2000, '재개').catch(() => {});
  await curl(['-x', x, `http://127.0.0.1:${D}/resumed`]);
  const l3 = await row((t) => t.includes('/resumed'));
  check('③ 기록 멈춤', r3.code === '200' && n3 === n3b && st3.includes('기록 멈춤') && l3 !== '', `멈춤 상태 "${st3}", curl ${r3.code}, 줄 ${n3} → ${n3b}, 재개 뒤 "${l3}"`);
  // ④
  const r4 = await curl(['-x', x, '-H', 'X-Mark: report', `http://127.0.0.1:${D}/detail-mark`]);
  await row((t) => t.includes('/detail-mark'));
  await pick('/detail-mark');
  let d4 = '';
  await waitFor(async () => { d4 = (await detail()) ?? ''; return d4.includes('X-Mark') && d4.includes('body-mark-report'); }, 5000, '상세').catch(() => {});
  check('④ 상세', r4.code === '200' && d4.includes('X-Mark') && d4.includes('report') && d4.includes('body-mark-report'), `curl ${r4.code}, 상세 앞 300자 ${shown(d4.slice(0, 300))}`);
  // ⑤
  await curl(['-x', x, `http://localhost:${D}/only-local`]);
  await curl(['-x', x, `http://127.0.0.1:${D}/other`]);
  await row((t) => t.includes('/other'));
  await filterHost('localhost');
  let f5 = [];
  await waitFor(async () => { f5 = await app.rows(); return f5.length > 0 && f5.every((t) => t.includes('localhost')); }, 5000, '필터').catch(() => {});
  const fs5 = await app.script('const e = document.querySelector("[data-filter-state]"); return e ? e.textContent : null;');
  await filterHost('');
  let all5 = [];
  await waitFor(async () => { all5 = await app.rows(); return all5.some((t) => t.includes('/other')); }, 5000, '빈 필터').catch(() => {});
  check('⑤ 호스트 필터', f5.length > 0 && f5.every((t) => t.includes('localhost')) && !f5.some((t) => t.includes('/other')) && all5.some((t) => t.includes('/other')), `필터 상태 "${fs5}", 걸린 줄 ${f5.length}개 ${JSON.stringify(f5)}, 빈 필터 뒤 ${all5.length}줄`);
  // ⑥
  const rawDest = await rawServer('127.0.0.1', await freePort(), () => ok('raw-ok'));
  let o6;
  try {
    o6 = await raw(P, Buffer.from(`GET http://127.0.0.1:${rawDest.port}/a\u202Egnp.exe HTTP/1.1\r\nHost: 127.0.0.1:${rawDest.port}\r\n\r\n`, 'utf8'));
  } finally {
    await rawDest.close();
  }
  const l6 = await row((t) => t.includes('gnp.exe'));
  const h6 = await app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes('gnp.exe')); return e ? e.getAttribute('data-hidden') : null;`);
  const r6b = await curl(['-x', x, '-m', '10', 'http://xn--pple-43d.invalid/puny']);
  const l6b = await row((t) => t.includes('xn--pple-43d.invalid'), 10000);
  check('⑥ 숨은 문자·punycode', o6.startsWith('HTTP/1.1 200') && l6.includes('⟨U+202E⟩') && !l6.includes('\u202E') && h6 === '1' && l6b.includes('аpple.invalid') && l6b.includes('섞인 문자'),
    `원시 TCP "${o6.split('\r\n')[0]}", 줄 ${shown(l6)} data-hidden=${h6} / curl xn--pple-43d.invalid ${r6b.code}, 줄 ${shown(l6b)}`);
  // ⑦
  const r7 = await curl(['-x', x, `http://127.0.0.1:${D}/evil`]);
  await row((t) => t.includes('/evil'));
  await pick('/evil');
  let d7 = '';
  await waitFor(async () => { d7 = (await detail()) ?? ''; return d7.includes('<img src=x onerror='); }, 5000, '표식').catch(() => {});
  await sleep(500);
  const e7 = await app.script('const e = document.querySelector("[data-detail]"); return e ? e.querySelectorAll("img,svg,script,iframe,a[href]").length : -1;');
  const p7 = await paused();
  const i7 = d7.indexOf('x-evil');
  check('⑦ 표식 헤더', r7.code === '200' && d7.includes('<img src=x onerror=') && e7 === 0 && p7 === false, `curl ${r7.code}, 상세 글자 ${shown(d7.slice(i7, i7 + 100))}, 실행 요소 ${e7}, 멈춤 ${p7}`);
  // ⑧
  const r8 = await new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '15', '-x', x, '-o', 'NUL', '-w', '%{http_code} %{size_download}', `http://127.0.0.1:${D}/gzip`]);
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => { const [code, size] = out.trim().split(' '); res({ code, size: Number(size) }); });
  });
  const got8 = r8.size;
  await row((t) => t.includes('/gzip'));
  await pick('/gzip');
  await waitFor(async () => app.script('return !!document.querySelector(\'button[data-action="decompress"]\');'), 5000, '버튼').catch(() => {});
  const b8 = await app.script('const b = document.querySelector(\'button[data-action="decompress"]\'); if (!b) return false; b.click(); return true;');
  let d8 = '';
  await waitFor(async () => { d8 = (await detail()) ?? ''; return d8.includes('unzipped-mark-report'); }, 5000, '풀기').catch(() => {});
  const s8 = await app.script('const e = document.querySelector("[data-decoded-state]"); return e ? e.textContent : null;');
  check('⑧ gzip 풀어 보기', r8.code === '200' && got8 === GZ.length && b8 === true && d8.includes('unzipped-mark-report'), `curl ${r8.code} 받은 ${got8}B(압축 ${GZ.length}B 그대로), 버튼 ${b8}, 상태 "${s8}"`);
  // ⑨
  if (!existsSync(CHROME)) {
    check('⑨ 사설망 보호(Chrome)', false, `Chrome 없음: ${CHROME}`);
  } else {
    const hits = [];
    const b = http.createServer((req, res) => { hits.push(req.url); res.end('b'); });
    const a = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<!doctype html><script>
        fetch('http://127.0.0.1:${B}/blocked', { mode: 'no-cors', referrerPolicy: 'no-referrer' }).catch(() => {});
        fetch('http://127.0.0.1:${B}/allowed', { mode: 'no-cors' }).catch(() => {});
      </script>`);
    });
    const B = await freePort();
    const A = await freePort();
    await new Promise((r) => b.listen({ host: '127.0.0.1', port: B }, r));
    await new Promise((r) => a.listen({ host: '127.0.0.1', port: A }, r));
    others.push(a, b);
    dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-app-report-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      `--proxy-server=127.0.0.1:${P}`, '--proxy-bypass-list=<-loopback>', `http://localhost:${A}/`], { stdio: 'ignore' });
    await waitFor(async () => hits.includes('/allowed'), 15000, '/allowed').catch(() => {});
    await sleep(2000);
    const r9 = await curl(['-x', x, `http://127.0.0.1:${B}/curl`]);
    const l9 = await row((t) => t.includes(`127.0.0.1:${B}/blocked`));
    const hint9 = await app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes('/blocked')); const h = e && e.querySelector('[data-private-net-hint]'); return h ? h.textContent : null;`);
    check('⑨ 사설망 보호(Chrome)', hits.includes('/allowed') && !hits.includes('/blocked') && r9.code === '200', `B가 받은 요청 ${JSON.stringify(hits)}, curl ${r9.code}, 막힌 줄 ${shown(l9)}, 안내 "${hint9}"`);
  }
} finally {
  if (chrome?.pid) spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
  for (const s of others) { s.closeAllConnections(); s.close(); }
  if (dir) { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {} }
  srv.closeAllConnections?.();
  srv.close();
  await app.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
