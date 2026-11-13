// [CORE-1 검토] 실측 실행기: tapp/ 를 %TEMP%\sumun-core1-review\tapp 로 복사하고 설정 변형마다 cargo build 후 실행한다.
// 실행: node scripts/probe/core1-review/run-tauri.mjs [V1 V2 V3 V4 V5 ...]
//  V1: csp null + capability core:default
//  V2: csp "default-src 'self'; script-src 'self'; ..." + core:default
//  V3: V2 csp + capability 파일 없음
//  V4: V2 + build.devUrl http://localhost:31987 (cargo build = 개발 빌드)
//  V5: V2 바이너리를 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=31986 로 실행
// 외부 역할 서버와 앱 모두 127.0.0.1·::1만 쓴다. WebView2 데이터는 %TEMP%\sumun-core1-review\wv-<변형>.
import { cpSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.join(os.tmpdir(), 'sumun-core1-review');
const WORK = path.join(BASE, 'tapp');
const cargo = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEVPORT = 31987;
const CDPPORT = 31986;
const CSP = "default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self'";

// 32x32 PNG(단색)와 그 PNG를 담은 ICO
function icons(dir) {
  mkdirSync(dir, { recursive: true });
  const w = 32;
  const rows = [];
  for (let y = 0; y < w; y++) { rows.push(Buffer.from([0])); rows.push(Buffer.alloc(w * 4, 0x80)); }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
  writeFileSync(path.join(dir, 'icon.png'), png);
  const h = Buffer.alloc(22); h.writeUInt16LE(0, 0); h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4);
  h[6] = w; h[7] = w; h.writeUInt16LE(1, 10); h.writeUInt16LE(32, 12); h.writeUInt32LE(png.length, 14); h.writeUInt32LE(22, 18);
  writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([h, png]));
}

function configure(v) {
  const conf = {
    productName: 'core1probe', version: '0.0.0', identifier: 'dev.sumun.core1probe',
    build: { frontendDist: 'dist' },
    app: { withGlobalTauri: false, windows: [], security: { csp: v === 'V1' ? null : CSP } },
    bundle: { active: false, icon: ['icons/icon.ico', 'icons/icon.png'] },
  };
  if (v === 'V4') conf.build.devUrl = `http://localhost:${DEVPORT}`;
  writeFileSync(path.join(WORK, 'tauri.conf.json'), JSON.stringify(conf, null, 2));
  const capDir = path.join(WORK, 'capabilities');
  rmSync(capDir, { recursive: true, force: true });
  if (v !== 'V3') {
    mkdirSync(capDir, { recursive: true });
    writeFileSync(path.join(capDir, 'default.json'), JSON.stringify({ identifier: 'default', windows: ['main'], permissions: ['core:default'] }, null, 2));
  }
}

function extPage(tag) {
  return `<!doctype html><html><body>external ${tag}<script>
const I = window.__TAURI_INTERNALS__;
const b = (q) => { new Image().src = '/beacon-${tag}?' + q; };
b('internals=' + typeof I + '&ipc=' + typeof window.ipc + '&chrome.webview=' + typeof (window.chrome && window.chrome.webview));
if (I) {
  I.invoke('report', { msg: 'EXTERNAL-INVOKE ${tag} ' + location.href }).then(() => b('invoke=ok')).catch((e) => b('invoke=err:' + encodeURIComponent(String(e))));
  I.invoke('plugin:window|set_title', { label: 'main', value: 'ext' }).then(() => b('settitle=ok')).catch((e) => b('settitle=err:' + encodeURIComponent(String(e))));
}
</script></body></html>`;
}

function server(port, host, log, tag) {
  const s = http.createServer((req, res) => {
    log.push(`${tag} ${req.method} ${decodeURIComponent(req.url)}`);
    if (req.url.startsWith('/page') || req.url === '/' || req.url.startsWith('/index')) { res.setHeader('content-type', 'text/html'); res.end(extPage(tag)); return; }
    res.end('x');
  });
  return new Promise((r) => s.listen(port, host, () => r(s)));
}

function listeners(pid) {
  const ps = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId)) | Select-Object -Unique } while ($ids.Count -ne $n); $names = $all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { "$($_.ProcessId):$($_.Name)" }; "TREE " + ($names -join ' '); Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "LISTEN $($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
  return (r.stdout ?? '').trim().split(/\r?\n/);
}

async function run(v) {
  const bv = v === 'V5' ? 'V2' : v;
  configure(bv);
  const b = spawnSync(cargo, ['build', '-q'], { cwd: WORK, encoding: 'utf8', timeout: 1800000 });
  if (b.status !== 0) { console.log(`${v} 빌드 실패\n${b.stderr}`); return; }
  const exe = path.join(WORK, 'target', 'debug', 'core1probe.exe');
  const log = [];
  const extPort = 20000 + Math.floor(Math.random() * 10000);
  const servers = [await server(extPort, '127.0.0.1', log, 'ext')];
  if (v === 'V4') { servers.push(await server(DEVPORT, '127.0.0.1', log, 'dev4')); servers.push(await server(DEVPORT, '::1', log, 'dev6')); }
  const env = { ...process.env };
  delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
  if (v === 'V5') env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${CDPPORT}`;
  const data = path.join(BASE, `wv-${v}`);
  const p = spawn(exe, ['--ext', String(extPort), '--secs', '9', '--data', data], { cwd: WORK, env });
  let out = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', () => {});
  await sleep(5500);
  const ls = listeners(p.pid);
  let cdp = 'n/a';
  if (v === 'V5') {
    try { const r = await fetch(`http://127.0.0.1:${CDPPORT}/json/list`); cdp = (await r.text()).replace(/\s+/g, ' ').slice(0, 400); } catch (e) { cdp = 'fetch err ' + e.cause?.code; }
  }
  await new Promise((r) => { const t = setTimeout(r, 8000); p.on('exit', () => { clearTimeout(t); r(); }); });
  spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { encoding: 'utf8' });
  for (const s of servers) s.close();
  console.log(`===== ${v} (csp=${bv === 'V1' ? 'null' : 'set'}, capability=${bv === 'V3' ? '없음' : 'core:default'}${v === 'V4' ? ', devUrl' : ''}${v === 'V5' ? ', CDP env' : ''})`);
  console.log(out.trim());
  console.log(ls.join('\n'));
  if (v === 'V5') console.log('CDP /json/list: ' + cdp);
  console.log(log.join('\n'));
}

mkdirSync(WORK, { recursive: true });
cpSync(path.join(HERE, 'tapp'), WORK, { recursive: true });
icons(path.join(WORK, 'icons'));
const vs = process.argv.slice(2);
for (const v of vs.length ? vs : ['V1', 'V2', 'V3', 'V4', 'V5']) await run(v);
