# [NET-5d] admin.ps1·user.ps1이 함께 쓰는 함수(점 찍어 불러옴 — 혼자 실행하지 않는다).
# 결과에 사용자 이름·SID(서비스 SID 밖)·주소를 내지 않는다(N40).

$SvcName = 'sumun-collector'
$SvcSid = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
# src/core/svc_plan.rs service_sddl()·parameters_sddl()과 같은 글자(바뀌면 여기도 — 실측 기준)
$PlanServiceSddl = "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;$SvcSid)"
$PlanParamsSddl = "O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;$SvcSid)"
$InstallDir = Join-Path $env:ProgramFiles 'sumun'
$ParamsPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$SvcName\Parameters"
$WerKey = 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\ExcludedApplications'
$WerKey32 = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\Windows Error Reporting\ExcludedApplications'
$ErrUnsafe = 536870918   # 0x2000_0006 CODE_SVC_UNSAFE
$Hello = '{"sumun_collector":1}'

if (-not ('SumunNet5d' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SumunNet5d {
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
function Test-PipeStarted($p) { return ($p.Hello -and $p.Second -ne '-' -and $p.Second -notlike '{"collector_error"*') }

function Get-EtwCount { return @(logman query -ets 2>$null | Select-String -SimpleMatch 'sumun-collector-').Count }
