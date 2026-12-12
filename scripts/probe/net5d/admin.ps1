# [NET-5d] 관리자 실측 — 관리자 PowerShell에서 사용자가 실행(PC 변경 ⑤: 설치·서비스 등록·HKLM·WER·서비스 SD).
#   -Step install : E840 설치 파일 /S → RUNNING → 등록 값(sc qc·qsidtype·qprivs·qfailure·qfailureflag)·WER 제외 값
#   -Step rest    : E842 SD 틀림(IU에 DC) → 고정 줄 → 되돌림 → 회복, E843 [탐색] S: 부분·4656 수,
#                   E844 같은 설치 파일로 업데이트, E845 제거와 남은 것
# 끝에 바꾼 것·남은 것을 출력한다(N38). 결과에 사용자 이름·SID·주소를 내지 않는다(N40).
# 결과: %TEMP%\sumun-net5d-<Step>.txt (Claude가 읽고 지움)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5d\admin.ps1 -Step install
param([Parameter(Mandatory = $true)][ValidateSet('install', 'rest')][string]$Step)
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }
. (Join-Path $PSScriptRoot 'scmsec.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$setup = Join-Path $root 'target\release\bundle\nsis\sumun_0.1.0_x64-setup.exe'
$builtCollector = Join-Path $root 'target\release\sumun-collector.exe'
$out = Join-Path $env:TEMP "sumun-net5d-$Step.txt"
$lines = New-Object System.Collections.Generic.List[string]
function Add-Line([string]$s) { $script:lines.Add($s); Write-Output $s }
function Add-Verdict([string]$name, [bool]$ok, [string]$detail) { Add-Line "$name $(if ($ok) { 'OK' } else { 'FAIL' }) $detail" }

function Get-SvcPid { $s = Get-CimInstance Win32_Service -Filter "Name='$SvcName'" -ErrorAction SilentlyContinue; if ($null -eq $s) { return -1 } else { return [int]$s.ProcessId } }
function Wait-Running([int]$sec, [int]$notPid = -1) {
  $end = (Get-Date).AddSeconds($sec)
  while ((Get-Date) -lt $end) {
    $s = Get-Service $SvcName -ErrorAction SilentlyContinue
    if ($null -ne $s -and $s.Status -eq 'Running') { $p = Get-SvcPid; if ($p -gt 0 -and $p -ne $notPid) { return $p } }
    Start-Sleep -Milliseconds 500
  }
  return -1
}
# 등록 값 묶음(글자) — 같으면 E844에서 비교
# sc 출력 줄을 "이름 : 값"으로 나눈다(이름이 빈 이어짐 줄은 앞 이름에 더함). 원래 출력은 %TEMP%\sumun-net5d-raw.txt에 덧붙임
function Read-ScFields([string[]]$out) {
  $f = [ordered]@{}
  $last = $null
  foreach ($l in $out) {
    $i = $l.IndexOf(':')
    if ($i -lt 0) { if ($l.Trim() -ne '' -and $null -ne $last) { $f[$last] = @($f[$last]) + $l.Trim() }; continue }
    $name = $l.Substring(0, $i).Trim()
    $val = $l.Substring($i + 1).Trim()
    if ($name -eq '' -and $null -ne $last) { $f[$last] = @($f[$last]) + $val; continue }
    if ($name -like '`[SC`]*') { continue }
    $f[$name] = @($val)
    $last = $name
  }
  return $f
}
function Get-Config {
  $raw = Join-Path $env:TEMP 'sumun-net5d-raw.txt'
  $o = [ordered]@{}
  foreach ($q in @('qc', 'qsidtype', 'qprivs', 'qfailure', 'qfailureflag')) {
    $args2 = @($q, $SvcName); if ($q -in @('qc', 'qprivs', 'qfailure')) { $args2 += '4096' }
    $o[$q] = @(& sc.exe @args2)
    (@("--- sc $q") + $o[$q]) | Add-Content -Encoding utf8 $raw
  }
  $qc = Read-ScFields $o.qc; $sid = Read-ScFields $o.qsidtype; $pr = Read-ScFields $o.qprivs; $fa = Read-ScFields $o.qfailure; $ff = Read-ScFields $o.qfailureflag
  $first = { param($h, $k) if ($h.Contains($k)) { (@($h[$k])[0] -split '\s+')[0] } else { '?' } }
  $whole = { param($h, $k) if ($h.Contains($k)) { @($h[$k])[0] } else { '?' } }
  $c = [ordered]@{
    type     = & $first $qc 'TYPE'
    start    = & $first $qc 'START_TYPE'
    error    = & $first $qc 'ERROR_CONTROL'
    image    = & $whole $qc 'BINARY_PATH_NAME'
    account  = & $whole $qc 'SERVICE_START_NAME'
    deps     = (@($qc['DEPENDENCIES']) | Where-Object { $_ -ne '' }) -join ','
    sidtype  = & $first $sid 'SERVICE_SID_TYPE'
    privs    = (@($pr['PRIVILEGES']) | Where-Object { $_ -ne '' }) -join ','
    reset    = & $first $fa 'RESET_PERIOD (in seconds)'
    actions  = ((@($fa['FAILURE_ACTIONS']) | Where-Object { $_ -ne '' } | ForEach-Object { if ($_ -match '^(RESTART|REBOOT|RUN PROCESS)\D*(\d+)') { "$($Matches[1])/$($Matches[2])" } else { "?($_)" } }) -join ',')
    command  = (@($fa['COMMAND_LINE']) -join '').Trim()
    noncrash = & $first $ff 'FAILURE_ACTIONS_ON_NONCRASH_FAILURES'
  }
  return [pscustomobject]$c
}
function Test-Config($c) {
  return ($c.type -eq '10' -and $c.start -eq '2' -and $c.error -eq '1' -and
    $c.image -eq ('"' + $InstallDir + '\sumun-collector.exe"') -and $c.account -eq 'NT AUTHORITY\LocalService' -and
    $c.sidtype -eq 'UNRESTRICTED' -and $c.privs -eq 'SeChangeNotifyPrivilege' -and $c.reset -eq '86400' -and
    $c.actions -eq 'RESTART/5000,RESTART/60000,RESTART/300000' -and $c.command -eq '' -and $c.noncrash -eq 'FALSE')
}
function Format-Config($c) { return (($c.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ') }
function Get-ParamsSddl { try { return (Get-Acl -Path $ParamsPath -ErrorAction Stop).Sddl } catch { return 'ERR' } }
function Get-Leftovers {
  $svcKey = Test-Path "HKLM:\SYSTEM\CurrentControlSet\Services\$SvcName"
  $wer = $null -ne (Get-ItemProperty -Path $WerKey -Name 'sumun-collector.exe' -ErrorAction SilentlyContinue)
  $procs = @(Get-Process -Name 'sumun', 'sumun-collector', 'sumun-svc' -ErrorAction SilentlyContinue).Count
  $null = & sc.exe query $SvcName; $q = $LASTEXITCODE
  return [pscustomobject]@{ ScQuery = $q; ServiceKey = $svcKey; Wer = $wer; Etw = (Get-EtwCount); Procs = $procs; Dir = (Test-Path $InstallDir) }
}

if (-not (Test-Path $setup)) { Add-Line "skipped: 설치 파일 없음($setup)"; $lines | Set-Content -Encoding utf8 $out; exit 3 }
Add-Line ("setup_time=" + (Get-Item $setup).LastWriteTime.ToString('s') + " step=$Step")

if ($Step -eq 'install') {
  $null = & sc.exe query $SvcName; $before = $LASTEXITCODE
  Add-Line "E840 before sc_query=$before old_files=$(@(Get-ChildItem $InstallDir -ErrorAction SilentlyContinue).Count)"
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  $pid1 = Wait-Running 30
  $c = Get-Config
  Add-Verdict 'E840-1 setup_exit_running' ($p.ExitCode -eq 0 -and $pid1 -gt 0) "exit=$($p.ExitCode) running_pid_found=$($pid1 -gt 0)"
  Add-Verdict 'E840-2 config' (Test-Config $c) (Format-Config $c)
  $w64 = Get-ItemProperty -Path $WerKey -Name 'sumun-collector.exe' -ErrorAction SilentlyContinue
  $w32 = Get-ItemProperty -Path $WerKey32 -Name 'sumun-collector.exe' -ErrorAction SilentlyContinue
  Add-Verdict 'E840-3 wer_64bit_only' ($null -ne $w64 -and $null -eq $w32) ("wer64=" + $(if ($w64) { $w64.'sumun-collector.exe' } else { '-' }) + " wer32=$($null -ne $w32)")
  Add-Line ("E840 files=" + ((Get-ChildItem $InstallDir -Name | Sort-Object) -join ","))
  Add-Line "바꾼 것: sumun 설치(C:\Program Files\sumun), 서비스 sumun-collector 등록·시작, Parameters 키, WER 제외 값 — 다음 단계(-Step rest)에서 업데이트 뒤 제거합니다."
} else {
  # 추가 실측(계획 밖 — E841-6 진단): 서비스 키 아래 Security·Parameters·서비스 키의 SD(관리자 읽기). 서비스 SID는 svc로
  foreach ($kp in @("HKLM:\SYSTEM\CurrentControlSet\Services\$SvcName\Security", $ParamsPath, "HKLM:\SYSTEM\CurrentControlSet\Services\$SvcName")) {
    $kn = Split-Path -Leaf $kp
    $ks = try { (Get-Acl -Path $kp -ErrorAction Stop).Sddl -replace [regex]::Escape($SvcSid), 'svc' } catch { "ERR($($_.Exception.Message -replace '\s+', ' '))" }
    Add-Line "extra key_sddl $kn=$ks"
  }
  # E842 — SD 틀림 → 고정 줄 → 되돌림
  $orig = ((& sc.exe sdshow $SvcName) -join '').Trim()
  $weak = $orig -replace '^D:([A-Z]*)', 'D:$1(A;;DC;;;IU)'
  $restored = $false
  try {
    $null = & sc.exe sdset $SvcName $weak; $setWeak = $LASTEXITCODE
    $bad = Invoke-PipeProbe 15 { Get-EtwCount }
    $runBad = (Get-Service $SvcName).Status
    Add-Verdict 'E842-1 weak_sd_fixed_line' ($setWeak -eq 0 -and $bad.Hello -and $bad.Second -eq ('{"collector_error":"start","code":' + $ErrUnsafe + '}') -and "$runBad" -eq 'Running' -and $bad.Extra -eq 0) "sdset=$setWeak hello=$($bad.Hello) second=$($bad.Second) state=$runBad etw_attached=$($bad.Extra) error=$($bad.Error)"
  } finally {
    $null = & sc.exe sdset $SvcName $orig; $setBack = $LASTEXITCODE
    $restored = ($setBack -eq 0)
  }
  Start-Sleep -Seconds 2
  $good = Invoke-PipeProbe 15 { Get-EtwCount }
  $now = ((& sc.exe sdshow $SvcName) -join '').Trim()
  Add-Verdict 'E842-2 restored_recovers' ($restored -and (Test-PipeStarted $good) -and $good.Extra -ge 1 -and $now -eq $orig) "sdset_back=$setBack hello=$($good.Hello) second=$($good.Second) etw_attached=$($good.Extra) sd_same=$($now -eq $orig) error=$($good.Error)"

  # E843 [탐색] — S: 부분, 연결 3번 전후 4656
  $sPart = if ($orig -match '(S:.*)$') { $Matches[1] } else { '-' }
  $t0 = Get-Date
  for ($i = 0; $i -lt 3; $i++) { $null = Invoke-PipeProbe 10 }
  $n4656 = try { @(Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 4656; StartTime = $t0 } -ErrorAction Stop | Where-Object { $_.Message -like "*$SvcName*" }).Count } catch { "읽기 실패($($_.Exception.Message -replace '\s+', ' '))" }
  Add-Line "E843 [탐색] sacl=$sPart events_4656_for_service_during_3_connects=$n4656"

  # E844 — 업데이트
  $pidOld = Get-SvcPid
  $cfgOld = Get-Config
  # E840-2 다시(73d7d4a 판의 sc 읽기 결함 — 고친 읽기로 같은 설치를 업데이트 전에 다시 잼, O76)
  Add-Verdict 'E840-2b config_reread' (Test-Config $cfgOld) (Format-Config $cfgOld)
  $parOld = Get-ParamsSddl
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  $pidNew = Wait-Running 30 $pidOld
  $cfgNew = Get-Config
  $parNew = Get-ParamsSddl
  $h1 = (Get-FileHash (Join-Path $InstallDir 'sumun-collector.exe') -ErrorAction SilentlyContinue).Hash
  $h2 = (Get-FileHash $builtCollector -ErrorAction SilentlyContinue).Hash
  Add-Verdict 'E844-1 update' ($p.ExitCode -eq 0 -and $pidNew -gt 0 -and $null -ne $h1 -and $h1 -eq $h2) "exit=$($p.ExitCode) new_pid=$($pidNew -gt 0) hash_same=$($h1 -eq $h2)"
  Add-Verdict 'E844-2 config_same' ((Test-Config $cfgNew) -and ((Format-Config $cfgNew) -eq (Format-Config $cfgOld)) -and $parNew -eq $parOld -and $parNew -ne 'ERR') "params_same=$($parNew -eq $parOld) config=$(Format-Config $cfgNew)"

  # E845 — 제거(NSIS 제거기는 임시 복사본으로 다시 떠 곧 끝나므로 남은 것을 60초까지 기다리며 본다)
  $un = Join-Path $InstallDir 'uninstall.exe'
  $p = Start-Process -FilePath $un -ArgumentList '/S' -Wait -PassThru
  $end = (Get-Date).AddSeconds(60)
  do { Start-Sleep -Seconds 1; $l = Get-Leftovers } while ((Get-Date) -lt $end -and ($l.ScQuery -ne 1060 -or $l.Dir -or $l.Procs -gt 0))
  Add-Verdict 'E845-1 uninstall_leftovers' ($p.ExitCode -eq 0 -and $l.ScQuery -eq 1060 -and -not $l.ServiceKey -and -not $l.Wer -and $l.Etw -eq 0 -and $l.Procs -eq 0 -and -not $l.Dir) "exit=$($p.ExitCode) sc_query=$($l.ScQuery) service_key=$($l.ServiceKey) wer=$($l.Wer) etw=$($l.Etw) procs=$($l.Procs) dir=$($l.Dir)"
  Add-Line "남은 것: 위 E845 줄(모두 없음이면 sumun이 설치되지 않은 상태). 서비스 SD는 E842에서 되돌린 뒤 제거로 함께 지워짐."
}
$lines | Set-Content -Encoding utf8 $out
