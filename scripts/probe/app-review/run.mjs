// [APP 검토 에이전트] APP(앱 창) 보안 사례용 실측. 해결 코드가 아니라 사실 확인만 한다.
// 사용: node scripts/probe/app-review/run.mjs <cdp|store|page|records|chrome|all>
// 실험 파일은 %TEMP%\sumun-app-review\ 아래에만. 포트는 20000~39999, 127.0.0.1만. 띄운 것은 끝에 모두 종료한다.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, rmSync, existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { launchApp, freePort, rawServer, ok, sleep, waitFor, curl, ROOT } from '../../../test/core/_app.mjs';

const TMP = path.join(os.tmpdir(), 'sumun-app-review');
mkdirSync(TMP, { recursive: true });
const EXE = path.join(ROOT, 'target', 'debug', 'sumun.exe');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const log = (...a) => console.log(...a);

function inRange(p) {
  if (!Number.isInteger(p) || p < 20000 || p > 39999) throw new Error(`포트 범위 밖: ${p}`);
  return p;
}

// 연결마다 첫 줄을 모으는 원시 서버(응답은 404)
async function counter(port) {
  const s = { lines: [], server: null };
  s.server = net.createServer((k) => {
    let buf = '';
    k.on('error', () => {});
    k.on('data', (d) => {
      buf += d.toString('latin1');
      if (buf.includes('\r\n')) {
        if (!k._seen) { s.lines.push(buf.slice(0, buf.indexOf('\r\n'))); k._seen = true; }
        if (buf.includes('\r\n\r\n')) k.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      }
    });
  });
  await new Promise((r, j) => { s.server.once('error', j); s.server.listen({ host: '127.0.0.1', port: inRange(port), exclusive: true }, r); });
  s.close = () => new Promise((r) => s.server.close(r));
  return s;
}

function killTree(pid) {
  spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
}

function procCount(name) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Name ${name} -ErrorAction SilentlyContinue | Measure-Object).Count`], { encoding: 'utf8' });
  return Number(r.stdout.trim());
}

function rawSend(port, text) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(Buffer.from(text, 'utf8')));
    setTimeout(() => { k.destroy(); res(out); }, 4000);
  });
}

// ---------- (a) C13 원격 디버깅 + C25 웹뷰가 스스로 보내는 요청 ----------
async function cdp() {
  const P = inRange(await freePort());
  const D = inRange(await freePort());
  const C = inRange(await freePort());
  const cnt = await counter(C);
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D} --proxy-server=127.0.0.1:${C}` };
  const app = spawn(EXE, [`--port=${P}`], { env, stdio: 'ignore' });
  try {
    const list = await waitFor(async () => {
      try { const r = await fetch(`http://127.0.0.1:${D}/json/list`); const j = await r.json(); return j.some((t) => t.type === 'page') ? j : null; } catch { return null; }
    }, 20000, 'CDP /json/list');
    const page = list.find((t) => t.type === 'page');
    log(`[cdp] 디버깅 포트 ${D} /json/list 항목 ${list.length}개, page url=${page?.url}`);
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
    const ev = (expr) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
    const val = (j) => j.result?.result?.value ?? j.result?.exceptionDetails?.exception?.description ?? JSON.stringify(j).slice(0, 200);
    // 기록 하나를 만든 뒤 CDP로 읽고, 명령을 부른다
    const T = inRange(await freePort());
    const srv = await rawServer('127.0.0.1', T, () => ok('cdp-body'));
    await curl(['-x', `http://127.0.0.1:${P}`, '-H', 'Cookie: sid=CDPMARK', `http://127.0.0.1:${T}/cdp-mark?token=CDPMARK`]);
    await sleep(1500);
    log(`[cdp] origin=${val(await ev('location.origin'))}`);
    log(`[cdp] 목록 글자(앞 200자)=${String(val(await ev('document.body.innerText'))).slice(0, 200).replace(/\n/g, ' | ')}`);
    log(`[cdp] invoke set_paused(true)=${JSON.stringify(val(await ev("window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})")))}`);
    log(`[cdp] invoke paused=${JSON.stringify(val(await ev("window.__TAURI_INTERNALS__.invoke('paused')")))}`);
    log(`[cdp] invoke flows_since(0) 개수=${JSON.stringify(val(await ev("window.__TAURI_INTERNALS__.invoke('flows_since',{after:0}).then(x=>x.length+' '+x.map(f=>f.url).join(','))")))}`);
    log(`[cdp] invoke 목록 밖 plugin:event|emit=${JSON.stringify(val(await ev("window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'x',payload:1}).then(()=>'ok',e=>'err '+e)")))}`);
    ws.close();
    await srv.close();
    await sleep(3000);
    log(`[cdp] 웹뷰가 --proxy-server(${C})로 보낸 요청 ${cnt.lines.length}개: ${JSON.stringify(cnt.lines.slice(0, 15))}`);
  } finally {
    killTree(app.pid);
    await cnt.close();
    await sleep(1500);
    const left = await fetch(`http://127.0.0.1:${D}/json/version`).then(() => 'open', () => 'closed');
    log(`[cdp] 종료 뒤 디버깅 포트 ${left}`);
  }
}

// ---------- (c) C29 웹뷰 저장소에 기록 내용이 남는지 ----------
function scan(dir, needles) {
  const hits = {};
  for (const n of needles) hits[n] = [];
  const bufs = needles.map((n) => [n, Buffer.from(n, 'utf8'), Buffer.from(n, 'utf16le')]);
  const walk = (d) => {
    let ents;
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        let b;
        try { if (statSync(p).size > 64 * 1024 * 1024) continue; b = readFileSync(p); } catch { continue; }
        for (const [n, u8, u16] of bufs) if (b.includes(u8) || b.includes(u16)) hits[n].push(path.relative(dir, p));
      }
    }
  };
  walk(dir);
  return hits;
}

async function store() {
  const mark = `STOREMARK${crypto.randomBytes(4).toString('hex')}`;
  const ctl = `CTLMARK${crypto.randomBytes(4).toString('hex')}`;
  const altDir = path.join(TMP, 'wvdata');
  rmSync(altDir, { recursive: true, force: true });
  process.env.WEBVIEW2_USER_DATA_FOLDER = altDir; // 이 환경 변수를 따르는지도 본다
  const P = inRange(await freePort());
  const T = inRange(await freePort());
  const srv = await rawServer('127.0.0.1', T, () => ok(`body-${mark}`));
  const app = await launchApp(EXE, P);
  try {
    await waitFor(async () => String(await app.state()).startsWith('켜짐'), 15000, '켜짐');
    await curl(['-x', `http://127.0.0.1:${P}`, '-H', `Cookie: sid=${mark}`, `http://127.0.0.1:${T}/${mark}?q=${mark}`]);
    await waitFor(async () => (await app.rows()).some((r) => r.includes(mark)), 10000, '표식 줄');
    log(`[store] 긍정 전제: DOM 줄에 표식 있음`);
    await app.script(`localStorage.setItem('probe', '${ctl}'); return 1;`);
    await sleep(3000);
  } finally {
    await app.close();
    await srv.close();
    delete process.env.WEBVIEW2_USER_DATA_FOLDER;
  }
  await sleep(2000);
  const def = path.join(process.env.LOCALAPPDATA, 'dev.sumun.app', 'EBWebView');
  log(`[store] WEBVIEW2_USER_DATA_FOLDER(${altDir}) 생김=${existsSync(altDir)}`);
  for (const d of [def, altDir]) {
    if (!existsSync(d)) continue;
    const h = scan(d, [mark, ctl]);
    log(`[store] ${d}: 기록 표식 파일 ${h[mark].length}개 ${JSON.stringify(h[mark].slice(0, 5))}, 대조(localStorage) 표식 파일 ${h[ctl].length}개 ${JSON.stringify(h[ctl].slice(0, 3))}`);
  }
  log(`[store] 대조 표식은 위 폴더의 localStorage에 남음 — 수동 정리 필요할 수 있음(값: 실험 표식뿐)`);
}

// 드라이버 없이 직접 켠 앱(실제 사용과 같은 폴더 %LOCALAPPDATA%\dev.sumun.app\EBWebView). 대조 표식은 CDP로 localStorage에 넣고 지운다
async function store2() {
  const mark = `STOREMARK${crypto.randomBytes(4).toString('hex')}`;
  const ctl = `CTLMARK${crypto.randomBytes(4).toString('hex')}`;
  const P = inRange(await freePort());
  const D = inRange(await freePort());
  const T = inRange(await freePort());
  const srv = await rawServer('127.0.0.1', T, () => ok(`body-${mark}`));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}` };
  const app = spawn(EXE, [`--port=${P}`], { env, stdio: 'ignore' });
  try {
    const list = await waitFor(async () => { try { const j = await (await fetch(`http://127.0.0.1:${D}/json/list`)).json(); return j.some((t) => t.type === 'page') ? j : null; } catch { return null; } }, 20000, 'CDP');
    const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let seq = 0; const pend = new Map();
    ws.onmessage = (m) => { const j = JSON.parse(m.data); pend.get(j.id)?.(j); pend.delete(j.id); };
    const ev = (expr) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })); });
    await curl(['-x', `http://127.0.0.1:${P}`, '-H', `Cookie: sid=${mark}`, `http://127.0.0.1:${T}/${mark}?q=${mark}`]);
    await sleep(1500);
    const seen = (await ev('document.body.innerText')).result?.result?.value ?? '';
    log(`[store2] 긍정 전제: 창 글자에 표식 ${seen.includes(mark)}`);
    await ev(`localStorage.setItem('probe', '${ctl}')`);
    await sleep(3000);
    ws.close();
  } finally {
    spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T'], { stdio: 'ignore' }); // 창 닫기(WM_CLOSE)
    await sleep(4000);
    killTree(app.pid);
    await srv.close();
  }
  await sleep(1000);
  const def = path.join(process.env.LOCALAPPDATA, 'dev.sumun.app', 'EBWebView');
  const h = scan(def, [mark, ctl]);
  log(`[store2] ${def}: 기록 표식 파일 ${h[mark].length}개 ${JSON.stringify(h[mark].slice(0, 5))}, 대조 표식 파일 ${h[ctl].length}개 ${JSON.stringify(h[ctl].slice(0, 3))}`);
}

// ---------- 창 안 실측: 10,000줄·base64·16진·압축 풀기·숨은 문자·복사 ----------
async function page() {
  const P = inRange(await freePort());
  const app = await launchApp(EXE, P);
  try {
    await waitFor(async () => String(await app.state()).startsWith('켜짐'), 15000, '켜짐');
    const s = (src) => app.script(src);
    const a = (src) => app.asyncScript(src);
    log(`[page] env ${JSON.stringify(await s(`return {ua: navigator.userAgent.match(/Edg\\/[\\d.]+/)?.[0], secure: isSecureContext, clip: typeof navigator.clipboard, fromB64: typeof Uint8Array.fromBase64, toHex: typeof Uint8Array.prototype.toHex, mem: !!performance.memory, csp: document.querySelector('meta[http-equiv]')?.content ?? null};`))}`);
    // 10,000줄 그리기: 기준선(0줄) 대비, 레이아웃 강제
    const render = await s(`
      const line = 'GET http://example.com/api/v1/items?id=12345&q=abcdefghij 200 → 93.184.216.34:80 요청 0B 응답 1532B';
      const run = (n) => { const box = document.createElement('ol'); document.body.append(box); const t0 = performance.now();
        for (let i = 0; i < n; i++) { const li = document.createElement('li'); li.textContent = line + i; box.append(li); }
        void box.offsetHeight; const t1 = performance.now(); box.remove(); return t1 - t0; };
      const base = run(0); const r1 = run(1000); const r10 = run(10000);
      const box = document.createElement('ol'); document.body.append(box); for (let i = 0; i < 10000; i++) { const li = document.createElement('li'); li.textContent = line + i; box.append(li); } void box.offsetHeight;
      let t0 = performance.now(); box.firstChild.textContent = 'x'; void box.offsetHeight; const one = performance.now() - t0;
      t0 = performance.now(); for (let k = 0; k < 20; k++) { box.children[k * 400].textContent = 'y' + k; } void box.offsetHeight; const twenty = performance.now() - t0;
      const m = new Map(); for (let i = 0; i < 10500; i++) m.set(i, 1); t0 = performance.now(); [...m.keys()].sort((a, b) => a - b); const sort = performance.now() - t0;
      const heap = performance.memory?.usedJSHeapSize; box.remove();
      return { base, r1000: r1, r10000: r10, update1: one, update20: twenty, sort10500: sort, nodes: document.querySelectorAll('*').length, heapMiB: heap && (heap / 1048576) };`);
    log(`[page] 10,000줄 그리기(ms) ${JSON.stringify(render)}`);
    // base64 1MiB → 바이트, 16진 덤프, 글자 보기
    const raw = crypto.randomBytes(1024 * 1024);
    const b64 = raw.toString('base64');
    const sha = crypto.createHash('sha256').update(raw).digest('hex');
    const dec = await a(`
      const done = arguments[arguments.length - 1];
      (async () => {
      const b64 = '${b64}';
      let t0 = performance.now(); const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const tAtob = performance.now() - t0;
      let tFrom = null; if (Uint8Array.fromBase64) { t0 = performance.now(); Uint8Array.fromBase64(b64); tFrom = performance.now() - t0; }
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', u))].map((x) => x.toString(16).padStart(2, '0')).join('');
      t0 = performance.now(); const hx = []; for (let o = 0; o < u.length; o += 16) { let l = o.toString(16).padStart(8, '0') + ' '; for (let j = 0; j < 16; j++) l += ' ' + u[o + j].toString(16).padStart(2, '0'); hx.push(l); }
      const text = hx.join('\\n'); const tHexBuild = performance.now() - t0;
      const pre = document.createElement('pre'); document.body.append(pre); t0 = performance.now(); pre.textContent = text; void pre.offsetHeight; const tHexLayout = performance.now() - t0; pre.remove();
      t0 = performance.now(); const s = new TextDecoder('utf-8').decode(u); const p2 = document.createElement('pre'); document.body.append(p2); p2.textContent = s; void p2.offsetHeight; const tText = performance.now() - t0; p2.remove();
      let badB64 = 'ok'; try { atob('!!!!'); } catch (e) { badB64 = e.name; }
      let fromBad = null; if (Uint8Array.fromBase64) { try { Uint8Array.fromBase64('ab c='); fromBad = 'accepted'; } catch (e) { fromBad = e.name; } }
      return { b64Len: b64.length, tAtob, tFrom, shaMatch: hash === '${sha}', hexChars: text.length, tHexBuild, tHexLayout, tText, badB64, fromBad };
      })().then(done, (e) => done('ERR ' + e));`);
    log(`[page] base64·16진·글자(ms) ${JSON.stringify(dec)}`);
    // 압축 폭탄: 256MiB 0 gzip·deflate·brotli, 1MiB에서 멈추기
    const zeros = Buffer.alloc(256 * 1024 * 1024);
    const gz = zlib.gzipSync(zeros, { level: 9 });
    const df = zlib.deflateSync(zeros, { level: 9 });
    const br = zlib.brotliCompressSync(zeros, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
    log(`[page] 폭탄 크기 gzip ${gz.length}B, deflate ${df.length}B, br ${br.length}B (원래 268435456B)`);
    for (const [fmtList, buf] of [[['gzip'], gz], [['deflate'], df], [['br', 'brotli'], br]]) {
      const r = await a(`
        const done = arguments[arguments.length - 1];
        (async () => {
          const bytes = Uint8Array.from(atob('${buf.toString('base64')}'), (c) => c.charCodeAt(0));
          const out = {};
          for (const fmt of ${JSON.stringify(fmtList)}) {
            let ds; try { ds = new DecompressionStream(fmt); } catch (e) { out[fmt] = 'unsupported ' + e.name; continue; }
            const t0 = performance.now(); const rd = new Blob([bytes]).stream().pipeThrough(ds).getReader();
            let n = 0, chunks = 0, maxChunk = 0;
            while (n < 1048576) { const { done, value } = await rd.read(); if (done) break; n += value.length; chunks++; maxChunk = Math.max(maxChunk, value.length); }
            await rd.cancel();
            const tCap = performance.now() - t0;
            out[fmt] = { readUntil1MiB: n, chunks, maxChunk, tCap };
          }
          return out;
        })().then(done, (e) => done('ERR ' + e));`);
      log(`[page] 압축 풀기 1MiB 상한 ${fmtList.join('/')} ${JSON.stringify(r)}`);
    }
    // 잘린 gzip(앞 1MiB만 보관된 경우 흉내) — 끝이 없는 스트림
    const trunc = zlib.gzipSync(crypto.randomBytes(300000)).subarray(0, 100000);
    log(`[page] 잘린 gzip 풀기 ${JSON.stringify(await a(`
      const done = arguments[arguments.length - 1];
      (async () => { const bytes = Uint8Array.from(atob('${trunc.toString('base64')}'), (c) => c.charCodeAt(0));
        const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(); let n = 0;
        try { for (;;) { const { done, value } = await rd.read(); if (done) return 'done ' + n; n += value.length; } } catch (e) { return 'error after ' + n + 'B: ' + e.name; } })().then(done, (e) => done('ERR ' + e));`))}`);
    // 숨은 문자: U+202E가 화면 순서를 바꾸는지(글자 위치), 영폭 문자가 폭 0인지
    const bidi = await s(`
      const sp = document.createElement('span'); sp.style.font = '16px monospace'; document.body.append(sp);
      sp.textContent = 'ab\\u202Ecd.exe';
      const x = (i) => { const r = document.createRange(); r.setStart(sp.firstChild, i); r.setEnd(sp.firstChild, i + 1); return Math.round(r.getBoundingClientRect().left); };
      const pos = { a: x(0), b: x(1), c: x(3), d: x(4), e_: x(5) };
      sp.textContent = 'ab'; const w2 = sp.getBoundingClientRect().width; sp.textContent = 'a\\u200Bb'; const wz = sp.getBoundingClientRect().width;
      sp.textContent = 'a\\u3164b'; const wh = sp.getBoundingClientRect().width; sp.textContent = 'a\\u{E0041}b'; const wt = sp.getBoundingClientRect().width;
      sp.remove();
      const url = new URL('http://xn--80ak6aa92e.com/'); const url2 = new URL('http://\\u0430pple.com/');
      return { pos, width_ab: w2, width_zwsp: wz, width_hangulFiller: wh, width_tag: wt, punyHost: url.hostname, cyrillicToAscii: url2.hostname };`);
    log(`[page] 숨은 문자 ${JSON.stringify(bidi)}`);
    // 복사: 사용자 동작 없이 clipboard·execCommand
    const clip = await a(`
      const done = arguments[arguments.length - 1];
      const lim = (p) => Promise.race([p.then(() => 'ok', (e) => e.name), new Promise((r) => setTimeout(() => r('2초 안에 끝나지 않음'), 2000))]);
      (async () => { const o = {};
        o.perm = await navigator.permissions.query({ name: 'clipboard-write' }).then((x) => x.state, (e) => e.name);
        o.write = await lim(navigator.clipboard.writeText('probe'));
        const ta = document.createElement('textarea'); ta.value = 'probe2'; document.body.append(ta); ta.select(); o.exec = document.execCommand('copy'); ta.remove();
        return o; })().then(done, (e) => done('ERR ' + e));`);
    log(`[page] 복사(사용자 동작 없음) ${JSON.stringify(clip)}`);
    // 없는 명령·인자 모양(새 명령이 생기기 전 기준선)
    const inv = await a(`
      const done = arguments[arguments.length - 1];
      const iv = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a).then((v) => 'ok ' + JSON.stringify(v).slice(0, 60), (e) => 'err ' + String(e).slice(0, 80));
      (async () => ({ detail: await iv('detail', { id: 1 }), plugin_clip: await iv('plugin:clipboard-manager|write_text', { text: 'x' }), opener: await iv('plugin:opener|open_url', { url: 'https://example.com' }),
        after_big: await iv('flows_since', { after: 18446744073709551615 }), after_big1: await iv('flows_since', { after: 18446744073709551616 }), after_float: await iv('flows_since', { after: 1.0 }) }))().then(done, (e) => done('ERR ' + e));`);
    log(`[page] invoke 기준선 ${JSON.stringify(inv)}`);
  } finally {
    await app.close();
  }
}

// ---------- 기록 칸에 숨은 문자·IDN·표식이 실제로 들어오는지 ----------
async function records() {
  const P = inRange(await freePort());
  const T = inRange(await freePort());
  const srv = await rawServer('127.0.0.1', T, () => ok('r'));
  const app = await launchApp(EXE, P);
  try {
    await waitFor(async () => String(await app.state()).startsWith('켜짐'), 15000, '켜짐');
    const reqs = [
      `GET http://127.0.0.1:${T}/a\u202Egnp.exe HTTP/1.1\r\nHost: 127.0.0.1:${T}\r\nConnection: close\r\n\r\n`,
      `GET http://127.0.0.1:${T}/z\u200Bw\u3164x HTTP/1.1\r\nHost: 127.0.0.1:${T}\r\nConnection: close\r\n\r\n`,
      `GET http://\u0430pple.com/ HTTP/1.1\r\nHost: \u0430pple.com\r\nConnection: close\r\n\r\n`,
      `CONNECT \u0430pple.com:443 HTTP/1.1\r\nHost: \u0430pple.com:443\r\n\r\n`,
      `GET http://xn--pple-43d.com:${T}/ HTTP/1.1\r\nHost: xn--pple-43d.com\r\nConnection: close\r\n\r\n`,
      `GET http://127.0.0.1:${T}/<img src=x onerror=alert(1)> HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
    ];
    for (const r of reqs) log(`[records] 응답 첫 줄: ${(await rawSend(P, r)).split('\r\n')[0]}`);
    await sleep(2000);
    const rows = await app.rows();
    for (const r of rows) log(`[records] 줄: ${JSON.stringify(r)}  code points: ${[...r].filter((c) => c.codePointAt(0) > 0x7e).map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase()).join(',')}`);
    log(`[records] img 요소 수 ${await app.script('return document.querySelectorAll("#flows img").length;')}`);
  } finally {
    await app.close();
    await srv.close();
  }
}

// ---------- (e) 공개 페이지 → 브라우저 → 프록시 → 숫자 IP(루프백 대리) ----------
async function chrome() {
  const P = inRange(await freePort());
  const A = inRange(await freePort());
  const B = inRange(await freePort());
  const hitsB = [];
  const reports = [];
  const http = await import('node:http');
  const html = `<!doctype html><script>
    fetch('http://127.0.0.1:${B}/pna-target', { mode: 'no-cors' }).then(() => 'ok', (e) => 'fail ' + e.name)
      .then((r) => { new Image().src = '/report?r=' + encodeURIComponent(r); });
  </script>`;
  const a = http.createServer((q, s) => {
    if (q.url.startsWith('/report')) { reports.push(decodeURIComponent(q.url.split('r=')[1] ?? '')); s.end('k'); return; }
    s.writeHead(200, { 'content-type': 'text/html' }); s.end(html);
  });
  const b = http.createServer((q, s) => { hitsB.push(`${q.method} ${q.url} via-proxy=${q.headers.via ?? '-'} origin=${q.headers.origin ?? '-'}`); s.end('b'); });
  await new Promise((r) => a.listen({ host: '127.0.0.1', port: A }, r));
  await new Promise((r) => b.listen({ host: '127.0.0.1', port: B }, r));
  const app = spawn(EXE, [`--port=${P}`], { stdio: 'ignore' });
  await waitFor(async () => new Promise((res) => { const k = net.connect({ host: '127.0.0.1', port: P }); k.on('connect', () => { k.destroy(); res(true); }); k.on('error', () => res(false)); }), 15000, '프록시 열림');
  const variants = [
    ['직접(프록시 없음), 페이지 A=public 덮어쓰기', ['--no-proxy-server', `--ip-address-space-overrides=127.0.0.1:${A}=public`]],
    ['프록시, 덮어쓰기 없음', [`--proxy-server=127.0.0.1:${P}`, '--proxy-bypass-list=<-loopback>']],
    ['프록시, 프록시 주소=public 덮어쓰기', [`--proxy-server=127.0.0.1:${P}`, '--proxy-bypass-list=<-loopback>', `--ip-address-space-overrides=127.0.0.1:${P}=public`]],
    ['프록시, 페이지 A=public 덮어쓰기', [`--proxy-server=127.0.0.1:${P}`, '--proxy-bypass-list=<-loopback>', `--ip-address-space-overrides=127.0.0.1:${A}=public`]],
  ];
  try {
    for (const [name, flags] of variants) {
      hitsB.length = 0; reports.length = 0;
      const dir = path.join(TMP, `chrome-${crypto.randomBytes(3).toString('hex')}`);
      const c = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', ...flags, `http://127.0.0.1:${A}/`], { stdio: 'ignore' });
      await sleep(7000);
      killTree(c.pid);
      await sleep(1000);
      log(`[chrome] ${name}: B 받은 요청 ${hitsB.length} ${JSON.stringify(hitsB)}, 페이지 보고 ${JSON.stringify(reports)}`);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  } finally {
    killTree(app.pid);
    a.close(); b.close();
  }
  await sleep(1000);
  log(`[chrome] 종료 뒤 chrome(headless 포함) 프로세스 수는 사용자 Chrome도 셈: ${procCount('chrome')}`);
}

const modes = { cdp, store, store2, page, records, chrome };
const want = process.argv.slice(2);
const list = want.includes('all') ? Object.keys(modes) : want;
for (const m of list) {
  log(`===== ${m} =====`);
  try { await modes[m](); } catch (e) { log(`[${m}] 오류: ${e.stack ?? e}`); }
}
log(`종료 뒤 sumun.exe 프로세스 ${procCount('sumun')}개`);
