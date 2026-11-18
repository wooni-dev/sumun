// [WID-2b] 한 번만 실행 시험 도우미: 앱 직접 실행(원격 디버깅·임시 웹뷰 폴더·stderr 모음), netstat 포트 주인, PowerShell 창 감시기(30ms)·이름 선점·프로세스 멈춤.
// 실제 마우스·키 입력은 보내지 않는다. PowerShell 본문은 ASCII만.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { freePort, waitFor, sleep } from '../core/_app.mjs';
import { attach } from './_nav.mjs';
import { wins, byTitle } from './_win.mjs';

export const x = (port) => `http://127.0.0.1:${port}`;
export const NAME = (port) => `Local\\sumun-show-${port}`;
export const IN_USE = (port) => `꺼짐(포트 ${port}를 다른 프로그램이 쓰고 있음)`;

// ---------- PowerShell 도우미(ASCII만) ----------
const PS_WATCH = `param([int]$Ms)
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W2bWatch {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static HashSet<uint> Seen = new HashSet<uint>();
  public static void Scan() { EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); Seen.Add(p); return true; }, IntPtr.Zero); }
}
'@
[W2bWatch]::Scan()
[Console]::Out.WriteLine('ready')
$end = (Get-Date).AddMilliseconds($Ms)
while ((Get-Date) -lt $end) { [W2bWatch]::Scan(); Start-Sleep -Milliseconds 30 }
[Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @([W2bWatch]::Seen)))`;

const PS_HOLD = `param([string]$Kind, [string]$Name, [int]$TargetPid = 0)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class W2bHold {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateMutexW(IntPtr a, bool o, string n);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateEventW(IntPtr a, bool m, bool s, string n);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint a, bool i, uint p);
  [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
  [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
}
'@
$h = [IntPtr]::Zero; $err = 0
if ($Kind -eq 'mutex') { $h = [W2bHold]::CreateMutexW([IntPtr]::Zero, $true, $Name); $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
if ($Kind -eq 'event') { $h = [W2bHold]::CreateEventW([IntPtr]::Zero, $false, $false, $Name); $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
if ($Kind -eq 'suspend') { $h = [W2bHold]::OpenProcess(0x800, $false, [uint32]$TargetPid); $err = [W2bHold]::NtSuspendProcess($h) }
[Console]::Out.WriteLine("held " + ($h -ne [IntPtr]::Zero) + " " + $err)
[void][Console]::In.ReadLine()
if ($Kind -eq 'suspend') { [void][W2bHold]::NtResumeProcess($h) }
[Console]::Out.WriteLine('released')`;

function psFile(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2b-ps-'));
  const f = path.join(dir, 'p.ps1');
  writeFileSync(f, body, 'ascii');
  return { f, dir };
}

// 오래 도는 PowerShell: 첫 줄(준비)을 기다리고, release()는 줄 하나를 보내 끝을 기다린다
async function psLong(body, args) {
  const { f, dir } = psFile(body);
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d.toString(); });
  const ended = new Promise((r) => p.on('exit', () => r()));
  await waitFor(async () => out.includes('\n'), 30000, `PowerShell 준비(${args.join(' ')})`);
  const first = out.split(/\r?\n/)[0];
  return {
    first,
    out: () => out,
    async release() { try { p.stdin.write('\n'); p.stdin.end(); } catch {} await Promise.race([ended, sleep(10000)]); try { p.kill(); } catch {} rmSync(dir, { recursive: true, force: true }); },
    async done() { await Promise.race([ended, sleep(60000)]); rmSync(dir, { recursive: true, force: true }); return out; },
  };
}
export const hold = (kind, name, pid = 0) => psLong(PS_HOLD, ['-Kind', kind, '-Name', name, '-TargetPid', String(pid)]);
// 창 감시: ms 동안 최상위 창을 가진 PID 모두
export const watch = (ms) => psLong(PS_WATCH, ['-Ms', String(ms)]);
export const watchedPids = async (w) => { const t = (await w.done()).trim().split(/\r?\n/).pop(); try { return JSON.parse(t).map(Number); } catch { return []; } };

// ---------- netstat ----------
function listening() {
  const out = spawnSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).stdout + spawnSync('netstat.exe', ['-ano', '-p', 'TCPv6'], { encoding: 'utf8' }).stdout;
  return out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((c) => c[0] === 'TCP' && c[3] === 'LISTENING').map((c) => ({ addr: c[1], pid: Number(c[4]) }));
}
export const owners = (port) => { const l = listening(); return { v4: l.find((e) => e.addr === `127.0.0.1:${port}`)?.pid ?? null, v6: l.find((e) => e.addr === `[::1]:${port}`)?.pid ?? null }; };
export const listensOf = (pid) => listening().filter((e) => e.pid === pid).map((e) => e.addr).sort();

// ---------- 앱 ----------
export const all = new Set();
// 앱을 켠다: 원격 디버깅 포트 D, 임시 웹뷰 폴더. stderr를 모은다. exit = {code, ms}
export async function start(exe, args) {
  let D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2b-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const t0 = Date.now();
  const child = spawn(exe, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
  const app = {
    pid: child.pid, D, dir, attached: [],
    stderr: () => stderr,
    exited: new Promise((r) => child.on('exit', (code) => r({ code, ms: Date.now() - t0 }))),
    pages: async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } },
    async main() {
      const t = await waitFor(async () => (await app.pages()).find((p) => p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html')), 20000, `main page 대상(PID ${child.pid})`);
      const a = await attach(t);
      a.id = t.id;
      app.attached.push(a);
      return a;
    },
    async kill() {
      for (const a of app.attached) a.close();
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await Promise.race([app.exited, sleep(10000)]);
      await sleep(500);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
  all.add(app);
  return app;
}
export async function killAll() {
  for (const a of all) await a.kill();
  all.clear();
}
export const state = (m) => m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? null');
export const rows = (m) => m.ev('[...document.querySelectorAll("[data-flow]")].map((e) => e.textContent)');
export const mainVisible = (pid) => byTitle(wins(pid), 'sumun')?.visible === true;
export const trays = (pid) => wins(pid).wins.filter((w) => w.cls === 'tray_icon_app').length;
export const hideMain = async (pid) => { wins(pid, 'sumun'); await waitFor(async () => !mainVisible(pid), 5000, 'main 숨김'); };
export const within = (p, ms) => Promise.race([p, sleep(ms).then(() => null)]);

export async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

