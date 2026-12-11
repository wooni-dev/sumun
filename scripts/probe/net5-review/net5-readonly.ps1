# [NET-5 검토] 읽기만 하는 실측(일반 권한). 바꾸는 것 없음. 커밋하지 않음.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5-review\net5-readonly.ps1
$ErrorActionPreference = 'Continue'
function Say($k, $v) { Write-Output ("{0} = {1}" -f $k, $v) }

# 1. 이 PC의 LOCAL SERVICE 서비스들의 등록 모양(sc 질의 — 읽기)
$ls = Get-CimInstance Win32_Service | Where-Object { $_.StartName -match 'LocalService' }
Say '1.ls_services' $ls.Count
$sidt = @{}; $fail = @{}; $flag = @{}; $privs = @{}; $sdIU = @{}; $noquote = 0; $own = 0
foreach ($s in $ls) {
  $n = $s.Name
  $t = (sc.exe qsidtype $n) -join ' '
  if ($t -match 'SERVICE_SID_TYPE:\s+(\w+)') { $sidt[$matches[1]]++ }
  $f = (sc.exe qfailure $n) -join ' '
  if ($f -match 'RESET_PERIOD \(in seconds\)\s*:\s*(\d+)') { $k = 'reset=' + $matches[1] } else { $k = 'none' }
  $acts = ([regex]::Matches($f, '(RESTART|RUN PROCESS|REBOOT)')).Count
  $fail["$k acts=$acts"]++
  $ff = (sc.exe qfailureflag $n) -join ' '
  if ($ff -match 'FAILURE_ACTIONS_ON_NONCRASH_FAILURES:\s*(\w+)') { $flag[$matches[1]]++ }
  $p = (sc.exe qprivs $n) -join ' '
  $pc = ([regex]::Matches($p, 'Se\w+Privilege')).Count
  $privs["n=$pc"]++
  $sd = (sc.exe sdshow $n) -join ''
  foreach ($m in [regex]::Matches($sd, '\(A;;([A-Z]+);;;(IU|AU|BU|WD|SU)\)')) { $sdIU[$m.Groups[2].Value + ':' + $m.Groups[1].Value]++ }
  $path = $s.PathName
  if ($path -and $path -notmatch '^"' -and $path -match ' ' -and $path -notmatch '^[A-Za-z]:\\Windows\\') { $noquote++ }
  if ($s.ServiceType -match 'Own') { $own++ }
}
Say '1.sid_type' (($sidt.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)x$($_.Value)" }) -join ' ')
Say '1.failure' (($fail.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 6 | ForEach-Object { "[$($_.Name)]x$($_.Value)" }) -join ' ')
Say '1.failureflag' (($flag.GetEnumerator() | ForEach-Object { "$($_.Name)x$($_.Value)" }) -join ' ')
Say '1.privs_count' (($privs.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)x$($_.Value)" }) -join ' ')
Say '1.sd_user_aces' (($sdIU.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Name)x$($_.Value)" }) -join ' ')
Say '1.own_process' $own
Say '1.unquoted_space_path_non_windows' $noquote

# 1b. 전체 서비스 중 Windows 밖 실행 파일 + 따옴표 없음 + 공백(이 PC)
$all = Get-CimInstance Win32_Service
$uq = $all | Where-Object { $_.PathName -and $_.PathName -notmatch '^"' -and $_.PathName -match '^[^"]* [^"]*\.exe' -and $_.PathName -notmatch '^[A-Za-z]:\\Windows\\' }
Say '1b.unquoted_with_space_total' $uq.Count

# 1c. 서비스 하나의 전체 모양(예시 — W32Time, LOCAL SERVICE)
foreach ($n in @('W32Time','EventLog')) {
  Say "1c.qc[$n]" ((sc.exe qc $n | Select-String 'TYPE|START_TYPE|ERROR_CONTROL|BINARY_PATH|SERVICE_START_NAME') -join ' | ').Trim()
  Say "1c.sid[$n]" ((sc.exe qsidtype $n | Select-String 'SID_TYPE') -join '').Trim()
  Say "1c.privs[$n]" (([regex]::Matches(((sc.exe qprivs $n) -join ' '), 'Se\w+Privilege') | ForEach-Object { $_.Value }) -join ',')
  Say "1c.failure[$n]" ((sc.exe qfailure $n | Select-String 'RESET|RESTART|REBOOT|COMMAND|FAILURE_ACTIONS') -join ' | ').Trim()
  Say "1c.sd[$n]" ((sc.exe sdshow $n) -join '').Trim()
}

# 2. sumun 서비스가 지금 있는지(없어야 함), 설치 상태
Say '2.sc_query_sumun' ((sc.exe query sumun-collector) -join ' ').Trim()
Say '2.sc_showsid' ((sc.exe showsid sumun-collector | Select-String 'SERVICE SID|STATUS') -join ' | ').Trim()
$u = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
Get-ChildItem $u -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; if ($p.DisplayName -eq 'sumun') { Say '2.uninst_key' $_.PSChildName; Say '2.uninst_ver' $p.DisplayVersion; Say '2.uninst_loc' $p.InstallLocation; Say '2.uninst_str' $p.UninstallString } }
$mk = Get-ChildItem 'HKLM:\SOFTWARE' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match 'sumun' }
Say '2.hklm_software_sumun' (($mk | ForEach-Object { $_.PSChildName }) -join ',')

# 3. 폴더 ACL(쓰기 계열 비트만 — 관리자 아닌 주체)
$writeBits = 0x2 -bor 0x4 -bor 0x10 -bor 0x40 -bor 0x100 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x40000000 -bor 0x10000000
$adminish = @('S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
foreach ($d in @('C:\','D:\','C:\Program Files','C:\Program Files\sumun','C:\Program Files (x86)','C:\ProgramData','C:\Windows\Temp')) {
  if (-not (Test-Path -LiteralPath $d)) { Say "3.acl[$d]" 'absent'; continue }
  try { $acl = Get-Acl -LiteralPath $d } catch { Say "3.acl[$d]" "read_fail $($_.Exception.Message)"; continue }
  $bad = @()
  foreach ($r in $acl.Access) {
    if ($r.AccessControlType -ne 'Allow') { continue }
    try { $sid = $r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = "$($r.IdentityReference)" }
    if ($adminish -contains $sid) { continue }
    if (([int64]$r.FileSystemRights -band $writeBits) -ne 0) { $bad += "${sid}:$($r.FileSystemRights)|$($r.InheritanceFlags)|$($r.PropagationFlags)" }
  }
  $o = try { $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value } catch { '?' }
  Say "3.acl[$d]" ("owner=$o weak=" + ($bad -join ' ; '))
}

# 4. WER 설정(읽기)
foreach ($k in @('HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting','HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps','HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\ExcludedApplications','HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Error Reporting')) {
  if (Test-Path $k) {
    $p = Get-ItemProperty $k -ErrorAction SilentlyContinue
    $names = ($p.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ','
    $subs = (Get-ChildItem $k -ErrorAction SilentlyContinue | ForEach-Object { $_.PSChildName }) -join ','
    Say "4.wer[$($k.Split('\')[-1])]" "values=[$names] subkeys=[$subs]"
  } else { Say "4.wer[$($k.Split('\')[-1])]" 'absent' }
}
Say '4.wersvc' ((sc.exe qc WerSvc | Select-String 'START_TYPE|SERVICE_START_NAME') -join ' | ').Trim()

# 5. 서비스 관리자 SD와 서비스 키 상속(읽기)
Say '5.scm_sd' ((sc.exe sdshow scmanager) -join '').Trim()
try { Say '5.services_key_sddl' (Get-Acl 'HKLM:\SYSTEM\CurrentControlSet\Services').Sddl } catch { Say '5.services_key_sddl' 'fail' }

# 6. 시스템 PATH 폴더 중 관리자 아닌 쓰기(서비스 DLL·실행 파일 찾기 경로)
$mp = [Environment]::GetEnvironmentVariable('Path','Machine').Split(';') | Where-Object { $_ }
$w = 0
foreach ($d in $mp) {
  $e = [Environment]::ExpandEnvironmentVariables($d)
  if (-not (Test-Path -LiteralPath $e)) { continue }
  try { $acl = Get-Acl -LiteralPath $e } catch { continue }
  foreach ($r in $acl.Access) {
    if ($r.AccessControlType -ne 'Allow') { continue }
    try { $sid = $r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { continue }
    if ($adminish -contains $sid -or $sid -eq 'S-1-3-0') { continue }
    if (([int64]$r.FileSystemRights -band (0x2 -bor 0x4)) -ne 0) { $w++; break }
  }
}
Say '6.machine_path_dirs' $mp.Count
Say '6.machine_path_writable' $w

# 7. 짧은 이름(8.3)과 Program Files
$fso = New-Object -ComObject Scripting.FileSystemObject
Say '7.short_programfiles' $fso.GetFolder('C:\Program Files').ShortPath
Say '7.env_programfiles' $env:ProgramFiles
Say '7.env_programw6432' $env:ProgramW6432
Say '7.reg_programfilesdir' (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion').ProgramFilesDir
