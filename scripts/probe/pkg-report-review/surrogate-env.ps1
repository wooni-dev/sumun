# [PKG 검토] 릴리스 시작 거부 우회 확인: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 값에 짝 없는 UTF-16 서로게이트를 섞으면
# Rust std::env::var가 NotUnicode 오류 -> None이 되어 판정이 놓치는가, 그리고 WebView2는 그 값을 그대로 써서 디버깅 포트를 여는가.
# 사용: powershell -NoProfile -File scripts/probe/pkg-report-review/surrogate-env.ps1 [-Exe target\release\sumun.exe] [-Mode surrogate|plain|benign]
#   surrogate: "<U+D800> --remote-debugging-port=D"  (검토 대상)
#   plain:     "--remote-debugging-port=D"           (대조: 거부되어야 함)
#   benign:    "<U+D800> --enable-logging"           (대조: 정상 시작)
# 임시 LOCALAPPDATA·웹뷰 폴더, 레지스트리·시스템 프록시는 쓰지 않는다. 끝나면 프로세스 트리를 끝내고 임시 폴더를 지운다.
param(
  [switch]$Echo,
  [string]$Exe = (Join-Path $PSScriptRoot '..\..\..\target\release\sumun.exe'),
  [ValidateSet('surrogate', 'plain', 'benign')][string]$Mode = 'surrogate',
  [int]$Seconds = 20
)
$ErrorActionPreference = 'Stop'

function Get-FreePort {
  $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $l.Start(); $p = $l.LocalEndpoint.Port; $l.Stop(); return $p
}
function Test-Port([int]$p) {
  $c = [System.Net.Sockets.TcpClient]::new()
  try { $t = $c.ConnectAsync('127.0.0.1', $p); return ($t.Wait(300) -and $c.Connected) } catch { return $false } finally { $c.Dispose() }
}

$port = Get-FreePort
do { $D = Get-FreePort } while ($D -eq $port)
$dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sumun-review-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null

$lone = [string][char]0xD800
switch ($Mode) {
  'surrogate' { $val = "$lone --remote-debugging-port=$D" }
  'plain' { $val = "--remote-debugging-port=$D" }
  'benign' { $val = "$lone --enable-logging" }
}

# .NET의 ProcessStartInfo.EnvironmentVariables는 환경 블록을 만들 때 짝 없는 서로게이트를 U+FFFD로 바꾼다(1차 실측).
# 그래서 자식용 환경 블록(UTF-16, 이 프로세스 환경 + 바꾼 값)을 직접 만들어 CreateProcessW(CREATE_UNICODE_ENVIRONMENT)에 넘긴다.
# 이 프로세스·사용자·시스템 환경은 바꾸지 않는다.
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class SumunReviewNative {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct SI { public int cb; public IntPtr r, d, t; public int x, y, w, h, cx, cy, fa, fl; public short sw, cb2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hp, ht; public int pid, tid; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CreateProcessW(string app, System.Text.StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, int flags, IntPtr env, string cwd, ref SI si, out PI pi);
  public static int Start(string app, string cmd, char[] block) {
    var si = new SI(); si.cb = Marshal.SizeOf(si); PI pi;
    IntPtr env = Marshal.AllocHGlobal(block.Length * 2); Marshal.Copy(block, 0, env, block.Length);
    try { if (!CreateProcessW(app, new System.Text.StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x400, env, null, ref si, out pi)) return -Marshal.GetLastWin32Error(); return pi.pid; }
    finally { Marshal.FreeHGlobal(env); }
  }
}
"@
$vars = @{}
foreach ($k in [Environment]::GetEnvironmentVariables().Keys) { $vars[$k.ToUpperInvariant()] = @($k, [Environment]::GetEnvironmentVariable($k)) }
$vars.Remove('SUMUN_TEST_SYSPROXY')
$vars['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = @('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', $val)
$vars['WEBVIEW2_USER_DATA_FOLDER'] = @('WEBVIEW2_USER_DATA_FOLDER', (Join-Path $dir 'wv'))
$vars['LOCALAPPDATA'] = @('LOCALAPPDATA', $dir)
$sb = [System.Text.StringBuilder]::new()
foreach ($key in ($vars.Keys | Sort-Object)) { [void]$sb.Append($vars[$key][0]).Append('=').Append($vars[$key][1]).Append([char]0) }
[void]$sb.Append([char]0)
$block = $sb.ToString().ToCharArray()

if ($Echo) {
  # 자식이 실제로 받은 값의 UTF-16 코드 단위를 파일로 남긴다
  $out = Join-Path $dir 'echo.txt'
  $ps = (Get-Command powershell.exe).Source
  $cmd = "`"$ps`" -NoProfile -Command `"([int[]][char[]]`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS | Select-Object -First 3 | ForEach-Object { '{0:X4}' -f `$_ }) -join ' ' | Set-Content -Encoding ascii '$out'`""
  $cpid = [SumunReviewNative]::Start($ps, $cmd, $block)
  if ($cpid -gt 0) { try { (Get-Process -Id $cpid).WaitForExit() } catch {} }
  Start-Sleep -Milliseconds 300
  $o = if (Test-Path $out) { Get-Content $out } else { "no output (pid=$cpid)" }
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  "echo mode=$Mode first-units=$o"
  return
}
$exePath = (Resolve-Path $Exe).Path
$cpid = [SumunReviewNative]::Start($exePath, "`"$exePath`" --port=$port", $block)
if ($cpid -le 0) { throw "CreateProcessW 실패 $cpid" }
$p = Get-Process -Id $cpid
$opened = @()
$end = (Get-Date).AddSeconds($Seconds)
while (-not $p.HasExited -and (Get-Date) -lt $end) {
  if (Test-Port $port) { if ($opened -notcontains "proxy:$port") { $opened += "proxy:$port" } }
  if (Test-Port $D) { if ($opened -notcontains "debug:$D") { $opened += "debug:$D" } }
  if ($opened -contains "debug:$D") { break }
  Start-Sleep -Milliseconds 300
}
$devtools = ''
if ($opened -contains "debug:$D") {
  try { $devtools = (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$D/json/version" -TimeoutSec 3).Content -replace '\s+', ' ' } catch { $devtools = "json/version 실패: $_" }
}
$exited = $p.HasExited
$code = if ($exited) { $p.ExitCode } else { 'running' }
if (-not $p.HasExited) { & taskkill.exe /PID $p.Id /T /F | Out-Null }
Start-Sleep -Milliseconds 1500
Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
"mode=$Mode exited=$exited code=$code opened=[$($opened -join ',')]"
if ($devtools) { "devtools=$($devtools.Substring(0, [Math]::Min(200, $devtools.Length)))" }
