# [NET-5h] admin.ps1·user.ps1이 함께 쓰는 함수(점 찍어 불러옴 — 혼자 실행하지 않는다).
# NET-5d scmsec.ps1을 바탕으로: 등록 값을 sc 글자 대신 레지스트리로 읽기(Get-RegConfig — NET-5d 관리자 창 sc 한국어 출력 결함),
# 키 SDDL 남기기(Get-KeySddl), 도우미 종료 코드를 src/core/svc_install.rs의 STEPS 표로 풀기(Expand-ExitCode — 표를 실행할 때 소스에서 읽음).
# 결과에 사용자 이름·SID(서비스 SID 밖)·주소를 내지 않는다(N40).

$SvcName = 'sumun-collector'
$SvcSid = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
# src/core/svc_plan.rs service_sddl()·parameters_sddl()과 같은 글자(바뀌면 여기도 — 실측 기준)
$PlanServiceSddl = "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;$SvcSid)"
$PlanParamsSddl = "O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;$SvcSid)"
$InstallDir = Join-Path $env:ProgramFiles 'sumun'
$SvcKeyPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$SvcName"
$ParamsPath = "$SvcKeyPath\Parameters"
$SecurityPath = "$SvcKeyPath\Security"
$WerKey = 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\ExcludedApplications'
$WerKey32 = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\Windows Error Reporting\ExcludedApplications'
$ErrUnsafe = 536870918   # 0x2000_0006 CODE_SVC_UNSAFE
$Hello = '{"sumun_collector":1}'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path

if (-not ('SumunNet5h' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SumunNet5h {
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenSCManagerW(string m, string d, uint a);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenServiceW(IntPtr h, string n, uint a);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool QueryServiceObjectSecurity(IntPtr h, uint info, byte[] sd, uint cb, out uint need);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool CloseServiceHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(byte[] sd, uint rev, uint info, out IntPtr s, out uint len);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  // 주인(1)·DACL(4)을 READ_CONTROL 하나로 읽어 SDDL로. 실패면 "ERR:<단계>:<번호>"
  public static string Sddl(string name, uint info) {
    IntPtr m = OpenSCManagerW(null, null, 1);
    if (m == IntPtr.Zero) return "ERR:scm:" + Marshal.GetLastWin32Error();
    try {
      IntPtr s = OpenServiceW(m, name, 0x20000);
      if (s == IntPtr.Zero) return "ERR:open:" + Marshal.GetLastWin32Error();
      try {
        uint need;
        QueryServiceObjectSecurity(s, info, new byte[1], 1, out need);
        if (need == 0) return "ERR:size:" + Marshal.GetLastWin32Error();
        byte[] buf = new byte[need];
        if (!QueryServiceObjectSecurity(s, info, buf, need, out need)) return "ERR:query:" + Marshal.GetLastWin32Error();
        IntPtr p; uint len;
        if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(buf, 1, info, out p, out len)) return "ERR:text:" + Marshal.GetLastWin32Error();
        try { return Marshal.PtrToStringUni(p); } finally { LocalFree(p); }
      } finally { CloseServiceHandle(s); }
    } finally { CloseServiceHandle(m); }
  }
}
'@
}

# DACL ACE를 "종류|SID|마스크|플래그" 글자로 정렬한 목록(별칭·글자 순서와 상관없이 비교)
function Get-AceKeys([string]$sddl) {
  $sd = New-Object System.Security.AccessControl.RawSecurityDescriptor($sddl)
  $keys = @()
  if ($null -ne $sd.DiscretionaryAcl) {
    foreach ($a in $sd.DiscretionaryAcl) { $keys += ('{0}|{1}|0x{2:X}|{3}' -f $a.AceType, $a.SecurityIdentifier.Value, $a.AccessMask, [int]$a.AceFlags) }
  }
  return ($keys | Sort-Object) -join ';'
}
function Get-OwnerSid([string]$sddl) {
  $sd = New-Object System.Security.AccessControl.RawSecurityDescriptor($sddl)
  if ($null -eq $sd.Owner) { return '-' } else { return $sd.Owner.Value }
}
# SID를 이름 대신 별칭으로(출력용 — 사람 계정 SID는 '사람'으로만)
function Get-SidLabel([string]$sid) {
  switch ($sid) {
    'S-1-5-18' { 'SY' } 'S-1-5-32-544' { 'BA' } 'S-1-5-4' { 'IU' } 'S-1-5-11' { 'AU' } 'S-1-5-32-545' { 'BU' }
    'S-1-5-19' { 'LS' } 'S-1-1-0' { 'WD' } 'S-1-3-0' { 'CO' }
    'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464' { 'TI' }
    default { if ($sid -eq $SvcSid) { 'svc' } elseif ($sid -like 'S-1-5-21-*') { '사람' } else { $sid } }
  }
}
# 출력용 SDDL: 서비스 SID → svc, 사람 계정 SID → 사람
function Format-Sddl([string]$s) { return ($s -replace [regex]::Escape($SvcSid), 'svc' -replace 'S-1-5-21-[0-9-]+', '사람') }
# 키 SDDL(주인·그룹·DACL). 못 읽으면 ERR(이유), 없으면 없음
function Get-KeySddl([string]$path) {
  if (-not (Test-Path $path)) { return '없음' }
  try { return (Format-Sddl (Get-Acl -Path $path -ErrorAction Stop).Sddl) } catch { return "ERR($($_.Exception.Message -replace '\s+', ' '))" }
}

# 등록 값을 레지스트리에서 읽는다(sc 글자는 창 언어에 따라 바뀜 — NET-5d)
function Get-RegConfig {
  $k = Get-Item -Path $SvcKeyPath -ErrorAction SilentlyContinue
  if ($null -eq $k) { return $null }
  $v = { param($n) $k.GetValue($n, $null, 'DoNotExpandEnvironmentNames') }
  # 바이트 배열은 스크립트 블록 출력으로 받으면 풀려 object[]가 되므로 직접 읽는다
  $fa = $k.GetValue('FailureActions', $null)
  $faText = '없음'
  if ($fa -is [byte[]]) {
    # SERVICE_FAILURE_ACTIONS 레지스트리 꼴: 다시 셈(4)·메시지(4)·명령(4)·개수(4)·자리(4) 뒤에 (종류 4, 지연 4) × 개수
    $reset = [BitConverter]::ToUInt32($fa, 0)
    $n = if ($fa.Length -ge 16) { [BitConverter]::ToUInt32($fa, 12) } else { 0 }
    if ($fa.Length -eq 20 + 8 * $n) {
      $acts = @()
      for ($i = 0; $i -lt $n; $i++) {
        $t = [BitConverter]::ToUInt32($fa, 20 + 8 * $i); $d = [BitConverter]::ToUInt32($fa, 24 + 8 * $i)
        $name = switch ($t) { 0 { 'NONE' } 1 { 'RESTART' } 2 { 'REBOOT' } 3 { 'RUN' } default { "T$t" } }
        $acts += "$name/$d"
      }
      $faText = "$reset;" + ($acts -join ',')
    } else { $faText = 'HEX:' + (($fa | ForEach-Object { $_.ToString('X2') }) -join '') }
  }
  $join = { param($x) if ($null -eq $x) { '없음' } else { (@($x) | Where-Object { $_ -ne '' }) -join ',' } }
  $c = [ordered]@{
    type     = & $v 'Type'
    start    = & $v 'Start'
    error    = & $v 'ErrorControl'
    image    = & $v 'ImagePath'
    account  = & $v 'ObjectName'
    sidtype  = & $v 'ServiceSidType'
    privs    = & $join (& $v 'RequiredPrivileges')
    failure  = $faText
    command  = & $join (& $v 'FailureCommand')
    noncrash = & $join (& $v 'FailureActionsOnNonCrashFailures')
    deps     = & $join (& $v 'DependOnService')
    group    = & $join (& $v 'Group')
  }
  return [pscustomobject]$c
}
function Test-RegConfig($c) {
  if ($null -eq $c) { return $false }
  return ($c.type -eq 16 -and $c.start -eq 2 -and $c.error -eq 1 -and
    $c.image -eq ('"' + $InstallDir + '\sumun-collector.exe"') -and $c.account -eq 'NT AUTHORITY\LocalService' -and
    $c.sidtype -eq 1 -and $c.privs -eq 'SeChangeNotifyPrivilege' -and
    $c.failure -eq '86400;RESTART/5000,RESTART/60000,RESTART/300000' -and $c.command -in @('없음', '') -and
    $c.noncrash -in @('없음', '0', '') -and $c.deps -in @('없음', '') -and $c.group -in @('없음', ''))
}
function Format-Config($c) { if ($null -eq $c) { return '서비스 키 없음' }; return (($c.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ') }

# 도우미 종료 코드 풀이(src/core/svc_install.rs decode_exit와 같은 규칙 — 단계 이름은 실행할 때 STEPS 표에서 읽음)
$script:StepsCache = $null
function Get-Steps {
  if ($null -ne $script:StepsCache) { return $script:StepsCache }
  $src = Get-Content -Raw -Encoding UTF8 (Join-Path $RepoRoot 'src\core\svc_install.rs')
  $m = [regex]::Match($src, 'pub const STEPS: &\[&str\] = &\[(.*?)\];', 'Singleline')
  $script:StepsCache = @([regex]::Matches($m.Groups[1].Value, '"([^"]*)"') | ForEach-Object { $_.Groups[1].Value })
  return $script:StepsCache
}
function Expand-ExitCode([int]$code) {
  if ($code -in @(0, 1, 2, 3, 3010)) { return "$code(" + @{ 0 = '성공'; 1 = '실행 못 함·옛 실패'; 2 = '인자 틀림'; 3 = '자리 틀림'; 3010 = '다시 시작 필요' }[$code] + ')' }
  $c = [uint32]([BitConverter]::ToUInt32([BitConverter]::GetBytes($code), 0))
  if (($c -band 0xE0000000) -ne 0x20000000) { return ('{0}(0x{1:X8} — 도우미 단계 코드 아님: 설치기·Windows 값)' -f $code, $c) }
  $verb = switch (($c -shr 24) -band 0xF) { 1 { 'install' } 2 { 'uninstall' } 3 { 'stop' } default { '?' } }
  $step = ($c -shr 16) -band 0xFF
  $steps = Get-Steps
  $name = if ($step -ge 1 -and $step -le $steps.Count) { $steps[$step - 1] } else { "표에 없음($step)" }
  $wide = if ($c -band 0x10000000) { ' 넘침(하위 16비트만)' } else { '' }
  return ('{0}(0x{1:X8} — 동사 {2}, 단계 {3} "{4}", Win32 {5}{6})' -f $code, $c, $verb, $step, $name, ($c -band 0xFFFF), $wide)
}

# sumun-collector 파이프에 붙어 판 줄 다음 첫 줄(하트비트 뺌)을 받는다. $whileAttached는 연결 중에 부를 블록(결과를 Extra에)
function Invoke-PipeProbe([int]$timeoutSec = 10, [scriptblock]$whileAttached = $null) {
  $r = [ordered]@{ Hello = $false; Second = '-'; Extra = $null; Error = $null }
  $cl = $null
  try {
    $cl = New-Object System.IO.Pipes.NamedPipeClientStream('.', $SvcName, [System.IO.Pipes.PipeDirection]::In, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification)
    $cl.Connect($timeoutSec * 1000)
    $rd = New-Object System.IO.StreamReader($cl)
    $got = New-Object System.Collections.Generic.List[string]
    $end = (Get-Date).AddSeconds($timeoutSec)
    $pending = $null
    while ((Get-Date) -lt $end -and $got.Count -lt 2) {
      if ($null -eq $pending) { $pending = $rd.ReadLineAsync() }
      if ($pending.Wait(200)) {
        $l = $pending.Result; $pending = $null
        if ($null -eq $l) { break }
        if ($l -ne '{"hb":1}') { $got.Add($l) }
      }
    }
    $r.Hello = ($got.Count -ge 1 -and $got[0] -eq $Hello)
    if ($got.Count -ge 2) {
      $s = $got[1]
      # 연결 줄(이벤트)은 내용을 내지 않는다(N40) — 오류·상태 줄만 그대로
      if ($s -like '{"collector_error"*' -or $s -like '{"lost":*') { $r.Second = $s } else { $r.Second = 'event' }
    }
    if ($null -ne $whileAttached) { Start-Sleep -Seconds 2; $r.Extra = & $whileAttached }
  } catch {
    $r.Error = ($_.Exception.Message -replace '\s+', ' ')
  } finally {
    if ($null -ne $cl) { $cl.Dispose() }
  }
  return [pscustomobject]$r
}
# 판 줄 뒤 둘째 줄이 오류가 아님. 둘째 줄이 오지 않은 경우(조용한 PC — 연결 이벤트 없음)는 '-'라 시작 판정을 ETW 세션 수로 함께 본다
function Test-PipeStarted($p) { return ($p.Hello -and $p.Second -notlike '{"collector_error"*') }

function Get-EtwCount { return @(logman query -ets 2>$null | Select-String -SimpleMatch 'sumun-collector-').Count }
