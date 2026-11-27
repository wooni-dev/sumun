# [NET 보안 검토] 읽기만 하는 실험(일반 권한). 바꾸는 것 없음.
# 단 하나의 예외: 7번은 "일반 권한으로 ETW 세션을 열 수 있는가"를 시도한다. 열리면 바로 멈춘다(열리지 않아야 정상).
# 출력에는 사용자 이름·주소를 넣지 않는다(공개 저장소 문서에 옮겨 적기 때문). 개수와 예/아니오만.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net-review\net-review-readonly.ps1
$ErrorActionPreference = 'Continue'
function Say($k, $v) { Write-Output ("{0} = {1}" -f $k, $v) }

# 1. 관리자인가, 무결성 수준
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Say '1.admin' $admin
$il = (whoami /groups | Select-String 'S-1-16-' | ForEach-Object { ($_ -split '\s+') | Where-Object { $_ -like 'S-1-16-*' } }) -join ','
Say '1.integrity_sid' $il

# 2. ETW 세션을 열 수 있는 그룹(Performance Log Users S-1-5-32-559) 구성원 수, 현재 토큰에 들어 있나
$plu = $id.Groups | Where-Object { $_.Value -eq 'S-1-5-32-559' }
Say '2.token_has_perf_log_users' ([bool]$plu)
try { $m = @(Get-LocalGroupMember -SID 'S-1-5-32-559' -ErrorAction Stop); Say '2.perf_log_users_members' $m.Count } catch { Say '2.perf_log_users_members' "읽기 실패: $($_.Exception.GetType().Name)" }

# 3. 로컬 계정 수(이름은 적지 않음) — 다른 사용자의 연결·DNS가 보일 수 있는 PC인가
try { $u = @(Get-LocalUser -ErrorAction Stop); Say '3.local_users_total' $u.Count; Say '3.local_users_enabled' (@($u | Where-Object Enabled)).Count } catch { Say '3.local_users' "읽기 실패" }

# 4. 일반 권한이 이미 보는 것: 연결 표의 PID(모든 사용자), DNS 캐시(시스템 전체)
$tcp = @(Get-NetTCPConnection -ErrorAction SilentlyContinue)
$pids = $tcp | ForEach-Object OwningProcess | Sort-Object -Unique
$noPath = 0; foreach ($p in $pids) { $pr = Get-Process -Id $p -ErrorAction SilentlyContinue; if (-not $pr -or -not $pr.Path) { $noPath++ } }
Say '4.tcp_rows' $tcp.Count
Say '4.tcp_owner_pids' (@($pids)).Count
Say '4.tcp_owner_pids_without_readable_path' $noPath
$udp = @(Get-NetUDPEndpoint -ErrorAction SilentlyContinue); Say '4.udp_endpoints' $udp.Count
try { $dc = @(Get-DnsClientCache -ErrorAction Stop); Say '4.dns_cache_entries_readable' $dc.Count } catch { Say '4.dns_cache' "읽기 실패" }

# 5. 이름 있는 파이프: 전체 수, sumun 이름이 이미 있나(선점 여부)
$pipes = @([System.IO.Directory]::GetFiles('\\.\pipe\'))
Say '5.named_pipes_total' $pipes.Count
Say '5.named_pipes_with_sumun' (@($pipes | Where-Object { $_ -match 'sumun' })).Count

# 6. 서비스: sumun 이름 서비스 있나, 서비스 관리자 보안(SDDL), SMB 서버(원격 파이프 경로) 상태
Say '6.services_with_sumun' (@(Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'sumun' -or $_.DisplayName -match 'sumun' })).Count
Say '6.sdshow_scmanager' ((sc.exe sdshow scmanager) -join '').Trim()
Say '6.sdshow_Dnscache' ((sc.exe sdshow Dnscache) -join '').Trim()
$ls = Get-Service LanmanServer -ErrorAction SilentlyContinue; Say '6.LanmanServer' "$($ls.Status) / $($ls.StartType)"

# 7. 일반 권한 ETW 세션 시도(열리지 않아야 정상). 열리면 바로 멈춘다
$o = logman create trace sumun-review-probe -p Microsoft-Windows-DNS-Client -rt -ets 2>&1
$code = $LASTEXITCODE
Say '7.logman_create_exit' $code
Say '7.logman_create_msg' (($o | Out-String).Trim() -replace '\s+', ' ')
if ($code -eq 0) { logman stop sumun-review-probe -ets | Out-Null; Say '7.stopped' 'yes' }
$q = logman query -ets 2>&1; Say '7.logman_query_exit' $LASTEXITCODE
Say '7.logman_query_lines' (@($q)).Count

# 8. 폴더 권한: 관리자가 아닌 주체(Users·Authenticated Users·Everyone·INTERACTIVE·현재 사용자)에 쓰기 계열 권한이 있나
$weak = @('S-1-5-32-545', 'S-1-5-11', 'S-1-1-0', 'S-1-5-4', $id.User.Value)
# 쓰기 계열 비트만: WriteData/CreateFiles 0x2, AppendData/CreateDirectories 0x4, DeleteSubdirectoriesAndFiles 0x40,
# Delete 0x10000, ChangePermissions 0x40000, TakeOwnership 0x80000, GENERIC_ALL 0x10000000, GENERIC_WRITE 0x40000000
# (1회차 결함: FullControl 전체를 마스크로 써서 ReadAndExecute도 쓰기로 잡혔다 — 고침)
$writeBits = 0x2 -bor 0x4 -bor 0x40 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x10000000 -bor 0x40000000
function Weak-Write($path) {
  if (-not (Test-Path -LiteralPath $path)) { return '없음' }
  try { $acl = Get-Acl -LiteralPath $path -ErrorAction Stop } catch { return '읽기 실패' }
  $hits = foreach ($a in $acl.Access) {
    if ($a.AccessControlType -ne 'Allow') { continue }
    try { $sid = $a.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { continue }
    $who = if ($sid -eq $id.User.Value) { 'ME' } elseif ($sid -eq 'S-1-3-0') { 'CREATOR_OWNER' } else { $sid }
    if (($weak -contains $sid) -and (([int64]$a.FileSystemRights -band $writeBits) -ne 0)) { "$who`:$($a.FileSystemRights)$(if ($a.PropagationFlags -match 'InheritOnly') {'(InheritOnly)'})" }
  }
  if ($hits) { return ($hits -join ' | ') } else { return '관리자 아닌 쓰기 없음' }
}
foreach ($p in @("$env:ProgramFiles", "$env:ProgramFiles\sumun", "$env:ProgramData", 'C:\', 'D:\', "$env:LOCALAPPDATA\sumun", "$env:SystemRoot\Temp")) {
  $label = $p -replace [regex]::Escape($env:USERPROFILE), '%USERPROFILE%'
  Say "8.weak_write[$label]" (Weak-Write $p)
}

# 9. 시스템(Machine) PATH 중 관리자 아닌 주체가 쓸 수 있는 폴더 수 — SYSTEM 서비스의 DLL 찾기에 들어간다
$mp = [Environment]::GetEnvironmentVariable('Path', 'Machine') -split ';' | Where-Object { $_ }
$wp = 0; $idx = 0
foreach ($d in $mp) { $idx++; $r = Weak-Write ([Environment]::ExpandEnvironmentVariables($d)); if ($r -notin @('관리자 아닌 쓰기 없음', '없음', '읽기 실패')) { $wp++; Say "9.machine_path_writable[#$idx]" ($r -replace 'S-1-5-21-[\d-]+', 'S-1-5-21-…') } }
Say '9.machine_path_dirs' (@($mp)).Count
Say '9.machine_path_writable_dirs' $wp

# 10. 설치된 sumun(제거 정보) — 설치 위치가 어디인지만
$keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
$inst = @(Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'sumun' })
Say '10.installed_sumun' $inst.Count
foreach ($i in $inst) { Say '10.install_location' (($i.InstallLocation, (Split-Path $i.UninstallString -ErrorAction SilentlyContinue) | Where-Object { $_ }) -join ' ; ') }

# 11. ETW 보안 설정 키(공급자·세션 권한) 읽기 가능 여부
try { $w = Get-Item 'HKLM:\SYSTEM\CurrentControlSet\Control\WMI\Security' -ErrorAction Stop; Say '11.wmi_security_values' $w.ValueCount
  foreach ($g in '7dd42a49-5329-4832-8dfd-43d979153a88', '1c95126e-7eea-49a9-a3fe-a378b03ddb4d', '0811c1af-7a07-4a06-82ed-869455cdf713') { Say "11.has_custom_sd[$g]" ($w.GetValueNames() -contains $g) }
} catch { Say '11.wmi_security' "읽기 실패: $($_.Exception.GetType().Name)" }

# 12. DNS-Client 운영 로그(켜져 있으면 일반 사용자가 다른 프로그램의 DNS 기록을 읽을 수 있나)
try { $l = Get-WinEvent -ListLog 'Microsoft-Windows-DNS-Client/Operational' -ErrorAction Stop; Say '12.dns_operational_enabled' $l.IsEnabled; Say '12.dns_operational_records' $l.RecordCount } catch { Say '12.dns_operational' "읽기 실패" }

# 13. NET-0 실측이 남긴 파일(%TEMP%\sumun-net0*) — 15초간의 DNS 이름·주소가 들어 있다
$left = @(Get-ChildItem -Path $env:TEMP -Filter 'sumun-net0*' -ErrorAction SilentlyContinue)
Say '13.net0_leftover_files' $left.Count
foreach ($f in $left) { Say '13.file' ("{0} {1}B" -f $f.Name, $f.Length) }

# 14. 설치 폴더 안 파일마다 관리자 아닌 쓰기(서비스 실행 파일이 이 폴더에 들어갈 때 바꿔치기 가능한가)
if (Test-Path "$env:ProgramFiles\sumun") {
  Get-ChildItem "$env:ProgramFiles\sumun" -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object {
    Say "14.weak_write[$($_.FullName.Substring($env:ProgramFiles.Length))]" (Weak-Write $_.FullName)
  }
}
