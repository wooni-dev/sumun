# NET-3c 보안 검토(별도 컨텍스트 검토 에이전트, 2026-11-30) — 일반 권한, PC 설정을 바꾸지 않는다.
# 하는 일:
#  1. SCM 밖에서 StartServiceCtrlDispatcherW를 부르면 무엇이 돌아오는지·얼마나 걸리는지(별도 powershell 프로세스에서)
#  2. (방법 결함 — CreateFile이 SYNCHRONIZE를 덧붙여 주인도 5가 나옴. 결과는 net3c-owner.ps1 c를 본다) 주인(owner)의 숨은 권한: 나에게 ACE가 없는 파이프(D:P(A;;FA;;;SY))도 주인이면 WRITE_DAC로 열어 DACL을 바꾸고
#     같은 이름 인스턴스를 더할 수 있는지. OWNER RIGHTS(OW) ACE를 넣으면 막히는지. 임시 파이프는 바로 닫음
#  3. LOCAL SERVICE 서비스들의 SCM 보안 설명자(sdshow)에서 대화형 사용자(IU)·인증된 사용자(AU)의 권한 글자 셈,
#     서비스 SID 종류(qsidtype)·필요한 특권 등록(qprivs) 수
#  4. 기록 파일 후보 폴더의 ACL(icacls) — ProgramData, LocalService 프로필, Windows\Temp, Program Files, 서비스 레지스트리 키
#  5. 서비스 끄기 시간 설정(WaitToKillServiceTimeout·ServicesPipeTimeout) 읽기
#  6. 릴리스 sumun-collector.exe의 가져오는 DLL과 KnownDLLs 비교, 디버그 인자·환경 변수 글자 셈
#  7. ETW 기본 보안(WMI\Security 0811c1af…)을 일반 권한으로 읽을 수 있는지, 읽히면 S-1-5-19(LS)·IU·BU 권한
#  8. 일반 사용자가 임시 폴더에서 정션·하드 링크·심볼릭 링크를 만들 수 있는지(%TEMP% 아래 새 폴더, 끝에 지움)
#  9. 릴리스 수집기를 인자 없이 직접 실행 — 종료 코드·시간·그 동안 파이프 이름. 표준 라이브러리가 읽는 환경 변수(RUST_MIN_STACK·RUST_BACKTRACE)를 준 판도
# 10. 서비스 SID 계산(sc.exe showsid — 등록 안 함): 이름 대소문자·다른 이름
# 11. 릴리스 실행 파일의 API 글자(자식·바깥 연결·계정 이름 찾기·파일·레지스트리 쓰기)
# 출력에서 내 SID는 OWN으로 가린다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3c-review\net3c-probe.ps1
$ErrorActionPreference = 'Continue'
$own = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Hide([string]$s) { return $s.Replace($own, 'OWN') }
$root = 'D:\secretary\sumun'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class R3c {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateNamedPipeW(string n, uint o, uint m, uint mx, uint ob, uint ib, uint t, ref SA sa);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint r, out IntPtr sd, IntPtr n);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint r, uint info, out IntPtr s, IntPtr n);
  [DllImport("advapi32.dll")] public static extern uint GetSecurityInfo(IntPtr h, int ty, uint i, IntPtr o, IntPtr g, IntPtr d, IntPtr s, out IntPtr sd);
  [DllImport("advapi32.dll")] public static extern uint SetSecurityInfo(IntPtr h, int ty, uint i, IntPtr o, IntPtr g, IntPtr d, IntPtr s);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetSecurityDescriptorDacl(IntPtr sd, out bool present, out IntPtr dacl, out bool def);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct SA { public int n; public IntPtr sd; public int inh; }
  public static string Sddl(IntPtr sd, uint info) {
    IntPtr s; if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, info, out s, IntPtr.Zero)) return "ERR" + Marshal.GetLastWin32Error();
    string r = Marshal.PtrToStringUni(s); LocalFree(s); return r;
  }
  public static IntPtr MakePipe(string name, string sddl, bool first, out int err) {
    IntPtr sd; ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero);
    SA sa = new SA(); sa.n = Marshal.SizeOf(typeof(SA)); sa.sd = sd; sa.inh = 0;
    // PIPE_ACCESS_OUTBOUND 2 | (FIRST 0x80000), byte/wait/reject remote 8
    IntPtr h = CreateNamedPipeW(name, 2u | (first ? 0x80000u : 0u), 8u, 255, 4096, 0, 0, ref sa);
    err = Marshal.GetLastWin32Error(); LocalFree(sd); return h;
  }
  public static string OwnerDacl(IntPtr h) {
    IntPtr sd; uint r = GetSecurityInfo(h, 6, 1 | 4, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out sd);
    if (r != 0) return "ERR" + r; string s = Sddl(sd, 1 | 4); LocalFree(sd); return s;
  }
  // 주인 권한으로 DACL 바꾸기: WRITE_DAC(0x40000)|READ_CONTROL(0x20000)로 연다
  public static string TryRewrite(string name, string newSddl) {
    IntPtr h = CreateFileW(name, 0x40000 | 0x20000, 0, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (h == new IntPtr(-1)) return "open_err=" + Marshal.GetLastWin32Error();
    IntPtr sd; ConvertStringSecurityDescriptorToSecurityDescriptorW(newSddl, 1, out sd, IntPtr.Zero);
    bool p, d; IntPtr dacl; GetSecurityDescriptorDacl(sd, out p, out dacl, out d);
    uint r = SetSecurityInfo(h, 6, 4 | 0x80000000, IntPtr.Zero, IntPtr.Zero, dacl, IntPtr.Zero);
    LocalFree(sd); CloseHandle(h);
    return "open_ok set_err=" + r;
  }
}
'@

# ---- 1. SCM 밖 StartServiceCtrlDispatcherW
$disp = @'
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class D1 {
  public delegate void Main(uint argc, IntPtr argv);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct E { public string name; public Main proc; }
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool StartServiceCtrlDispatcherW(E[] t);
  static void M(uint a, IntPtr v) {}
  public static string Run() {
    E[] t = new E[2]; t[0].name = "sumun-collector"; t[0].proc = M; t[1].name = null; t[1].proc = null;
    var sw = System.Diagnostics.Stopwatch.StartNew();
    bool ok = StartServiceCtrlDispatcherW(t); int e = Marshal.GetLastWin32Error();
    return "ok=" + ok + " err=" + e + " ms=" + sw.ElapsedMilliseconds;
  }
}
"@
[D1]::Run()
'@
$enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($disp))
$r1 = powershell -NoProfile -EncodedCommand $enc
"1.dispatcher_outside_scm = $r1"

# ---- 2. 주인의 숨은 권한(파이프)
$tag = [Guid]::NewGuid().ToString('N').Substring(0, 8)
foreach ($c in @(@('noOW', 'D:P(A;;FA;;;SY)'), @('withOW', 'D:P(A;;FA;;;SY)(A;;RC;;;OW)'))) {
  $name = "\\.\pipe\sumun-net3c-review-$tag-$($c[0])"
  $e = 0; $h = [R3c]::MakePipe($name, $c[1], $true, [ref]$e)
  if ($h -eq [IntPtr](-1)) { "2.owner[$($c[0])] create_err=$e"; continue }
  $before = Hide ([R3c]::OwnerDacl($h))
  $rw = [R3c]::TryRewrite($name, "D:(A;;FA;;;SY)(A;;FA;;;$own)")
  $after = Hide ([R3c]::OwnerDacl($h))
  $e2 = 0; $h2 = [R3c]::MakePipe($name, 'D:(A;;FA;;;SY)', $false, [ref]$e2)
  $added = ($h2 -ne [IntPtr](-1))
  if ($added) { [void][R3c]::CloseHandle($h2) }
  [void][R3c]::CloseHandle($h)
  "2.owner[$($c[0])] before=$before rewrite=$rw after=$after add_instance_ok=$added add_err=$e2"
}
$left = @([IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_ -like "*sumun-net3c-review-$tag*" }).Count
"2.remaining_review_pipes = $left"

# ---- 3. LOCAL SERVICE 서비스의 SCM 보안 설명자
$ls = @(Get-CimInstance Win32_Service | Where-Object { $_.StartName -match 'LocalService' })
$cnt = @{ total = 0; IU_CR = 0; IU_RP = 0; IU_WP = 0; IU_PC = 0; AU_CR = 0; AU_RP = 0; sd_err = 0; privs_registered = 0; sid_unr = 0; sid_res = 0; sid_none = 0 }
foreach ($s in $ls) {
  $cnt.total++
  $sd = (sc.exe sdshow $s.Name | Where-Object { $_ -match 'D:' }) -join ''
  if (-not $sd) { $cnt.sd_err++ } else {
    foreach ($ace in [regex]::Matches($sd, '\(A;;([A-Z]+);;;(IU|AU)\)')) {
      $rights = $ace.Groups[1].Value; $who = $ace.Groups[2].Value
      foreach ($k in 'CR', 'RP', 'WP', 'PC') {
        $pairs = for ($i = 0; $i -lt $rights.Length; $i += 2) { $rights.Substring($i, 2) }
        if ($pairs -contains $k -and $cnt.ContainsKey("$who`_$k")) { $cnt["$who`_$k"]++ }
      }
    }
  }
  $p = (sc.exe qprivs $s.Name) -join ' '
  if ($p -match 'Se\w+Privilege') { $cnt.privs_registered++ }
  $t = (sc.exe qsidtype $s.Name) -join ' '
  if ($t -match 'UNRESTRICTED') { $cnt.sid_unr++ } elseif ($t -match 'RESTRICTED') { $cnt.sid_res++ } elseif ($t -match 'NONE') { $cnt.sid_none++ }
}
"3.localservice_scm = " + (($cnt.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ')
$ex = $ls | Where-Object { $_.Name -eq 'EventLog' -or $_.Name -eq 'nsi' } | Select-Object -First 1
if ($ex) {
  "3.example_sdshow[$($ex.Name)] = " + ((sc.exe sdshow $ex.Name | Where-Object { $_ -match 'D:' }) -join '')
  "3.example_qprivs[$($ex.Name)] = " + (((sc.exe qprivs $ex.Name) | Where-Object { $_ -match 'Se\w+' }) -join ',').Replace(' ', '')
}

# ---- 4. 후보 폴더·키 ACL
foreach ($p in @('C:\ProgramData', 'C:\Windows\ServiceProfiles\LocalService', 'C:\Windows\ServiceProfiles\LocalService\AppData\Local', 'C:\Windows\Temp', 'C:\Program Files')) {
  $a = (icacls $p 2>&1 | Select-Object -SkipLast 2 | ForEach-Object { $_.Trim() -replace [regex]::Escape($p), '' }) -join ' | '
  "4.acl[$p] = " + (Hide $a)
}
"4.programdata_sumun_exists = " + (Test-Path 'C:\ProgramData\sumun')
foreach ($k in @('HKLM:\SYSTEM\CurrentControlSet\Services\EventLog', 'HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Parameters')) {
  try { "4.regacl[$k] = " + (Hide (Get-Acl $k -ErrorAction Stop).Sddl) } catch { "4.regacl[$k] = ERR " + $_.Exception.Message }
}

# ---- 5. 끄기 시간
foreach ($v in 'WaitToKillServiceTimeout', 'ServicesPipeTimeout') {
  $x = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control' -Name $v -ErrorAction SilentlyContinue).$v
  "5.$v = $(if ($x) { $x } else { '(없음 — 기본값)' })"
}

# ---- 6. 릴리스 실행 파일의 가져오는 DLL·글자
$exe = "$root\target\release\sumun-collector.exe"
$dbg = "$root\target\debug\sumun-collector.exe"
"6.release_exe_time = " + (Get-Item $exe).LastWriteTime.ToString('s')
$b = [IO.File]::ReadAllBytes($exe)
$ascii = [Text.Encoding]::ASCII.GetString($b)
$dlls = [regex]::Matches($ascii, '[A-Za-z0-9_\-\.]+\.(dll|DLL)') | ForEach-Object { $_.Value.ToLower() } | Sort-Object -Unique
$known = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\KnownDLLs').PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { "$($_.Value)".ToLower() }
"6.release_dll_names = " + ($dlls -join ',')
"6.release_dll_not_knowndll = " + (($dlls | Where-Object { $known -notcontains $_ -and $_ -notlike 'api-ms-*' }) -join ',')
$bd = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($dbg))
foreach ($w in '--etw', '--pipe=', '--replay=', 'SUMUN_', 'sumun-collector-dbg', 'StartServiceCtrlDispatcher', 'RegisterServiceCtrlHandler') {
  $rc = ([regex]::Matches($ascii, [regex]::Escape($w))).Count
  $dc = ([regex]::Matches($bd, [regex]::Escape($w))).Count
  "6.strings[$w] release=$rc debug=$dc"
}

# ---- 7. ETW 기본 보안
try {
  $v = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\WMI\Security' -Name '0811c1af-7a07-4a06-82ed-869455cdf713' -ErrorAction Stop).'0811c1af-7a07-4a06-82ed-869455cdf713'
  $sdo = New-Object Security.AccessControl.RawSecurityDescriptor($v, 0)
  "7.etw_default_sd = " + (Hide $sdo.GetSddlForm('All'))
} catch { "7.etw_default_sd = ERR " + $_.Exception.GetType().Name + ' ' + $_.Exception.Message }

# ---- 8. 링크 만들기(일반 사용자)
$t = Join-Path $env:TEMP "sumun-net3c-review-$tag"
New-Item -ItemType Directory $t | Out-Null
New-Item -ItemType Directory "$t\real" | Out-Null
Set-Content "$t\target.txt" 'x'
$j = (cmd /c mklink /J "$t\junction" "$t\real" 2>&1) -join ' '
"8.junction = " + ($(if (Test-Path "$t\junction") { 'ok' } else { "fail $j" }))
$hl = (cmd /c mklink /H "$t\hard.txt" "$t\target.txt" 2>&1) -join ' '
"8.hardlink_own_file = " + ($(if (Test-Path "$t\hard.txt") { 'ok' } else { "fail $hl" }))
$hl2 = (cmd /c mklink /H "$t\hard-sys.txt" 'C:\Windows\System32\drivers\etc\hosts' 2>&1) -join ' '
"8.hardlink_system_file = " + ($(if (Test-Path "$t\hard-sys.txt") { 'ok' } else { 'fail ' + ($hl2 -replace '\s+', ' ') }))
$sl = (cmd /c mklink "$t\sym.txt" "$t\target.txt" 2>&1) -join ' '
"8.file_symlink = " + ($(if (Test-Path "$t\sym.txt") { 'ok' } else { 'fail ' + ($sl -replace '\s+', ' ') }))
cmd /c rmdir "$t\junction" 2>&1 | Out-Null
Remove-Item -Recurse -Force $t
"8.cleanup_left = " + (Test-Path $t)

# ---- 9. 릴리스 수집기를 직접 실행
$sw = [Diagnostics.Stopwatch]::StartNew()
$pr = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
$seen = 0
for ($i = 0; $i -lt 30 -and -not $pr.HasExited; $i++) {
  if ([IO.Directory]::GetFiles('\\.\pipe\') -contains '\\.\pipe\sumun-collector') { $seen++ }
  Start-Sleep -Milliseconds 100
}
if (-not $pr.HasExited) { $pr.Kill(); "9.release_direct = still_running_after_3s (killed)" } else {
  $pr.WaitForExit(); "9.release_direct exit=$($pr.ExitCode) ms=$($sw.ElapsedMilliseconds) pipe_seen=$seen"
}

$env:RUST_MIN_STACK = '1'; $env:RUST_BACKTRACE = 'full'; $env:SUMUN_DEBUG = '1'
$sw = [Diagnostics.Stopwatch]::StartNew()
$pr = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
for ($i = 0; $i -lt 30 -and -not $pr.HasExited; $i++) { Start-Sleep -Milliseconds 100 }
if (-not $pr.HasExited) { $pr.Kill(); "9.release_direct_env = still_running_after_3s (killed)" } else { $pr.WaitForExit(); "9.release_direct_env exit=$($pr.ExitCode) ms=$($sw.ElapsedMilliseconds)" }
Remove-Item Env:RUST_MIN_STACK, Env:RUST_BACKTRACE, Env:SUMUN_DEBUG

# ---- 10. 서비스 SID 계산
foreach ($n in 'sumun-collector', 'SUMUN-COLLECTOR', 'sumun-collector2') { "10.showsid[$n] = " + ((sc.exe showsid $n | Select-String 'SERVICE SID').Line) }

# ---- 11. 릴리스 실행 파일의 API 글자
foreach ($w in 'CreateProcessW', 'LookupAccountSidW', 'LookupAccountNameW', 'WSAStartup', 'getaddrinfo', 'WinHttpOpen', 'InternetOpenW', 'CreateFileW', 'MoveFileExW', 'RegSetValueExW', 'ImpersonateNamedPipeClient', 'SetServiceStatus', 'AdjustTokenPrivileges', 'SetSecurityInfo', 'RUST_BACKTRACE', 'RUST_MIN_STACK') {
  "11.release_str[$w] = " + ([regex]::Matches($ascii, [regex]::Escape($w))).Count
}
