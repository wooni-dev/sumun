# [NET-5h] 관리자 다시 실측 — 관리자 PowerShell에서 사용자가 실행(PC 변경 ⑤: 설치·서비스 등록·HKLM·WER·서비스 SD).
#   -Step install : E864 설치 파일 /S → RUNNING → 레지스트리 등록 값·WER 제외 값, E865 [탐색] 설치 직후 키 SDDL
#   -Step rest    : E867 SD 틀림(IU에 DC) → 고정 줄 → 되돌림 → 회복, E868 [탐색] S: 부분·4656 수,
#                   E869 같은 설치 파일로 업데이트(E865 업데이트 전후 SDDL), E870 제거와 남은 것·걸린 시간
# NET-5d admin.ps1과 다른 점: 등록 값을 레지스트리로 읽음, 0이 아닌 종료 코드를 STEPS 표로 풀어 씀, 제거 시간을 잼, 연결 중 ETW 세션 수.
# 끝에 바꾼 것·남은 것을 출력한다(N38). 결과에 사용자 이름·SID·주소를 내지 않는다(N40).
# 결과: %TEMP%\sumun-net5h-<Step>-<yyyyMMdd-HHmmss>.txt — 실행마다 새 파일(앞 결과를 덮지 않음 — 2026-12-13 rest 첫 결과를 두 번째 실행이 덮음). Claude가 읽고 지움
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5h\admin.ps1 -Step install
param([Parameter(Mandatory = $true)][ValidateSet('install', 'rest')][string]$Step)
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }
. (Join-Path $PSScriptRoot 'scmsec.ps1')
$setup = Join-Path $RepoRoot 'target\release\bundle\nsis\sumun_0.1.0_x64-setup.exe'
$builtCollector = Join-Path $RepoRoot 'target\release\sumun-collector.exe'
$out = Join-Path $env:TEMP ("sumun-net5h-$Step-" + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.txt')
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
function Add-KeySddls([string]$when) {
  foreach ($kp in @($SvcKeyPath, $SecurityPath, $ParamsPath)) {
    Add-Line "E865 [탐색] $when key_sddl $(Split-Path -Leaf $kp)=$(Get-KeySddl $kp)"
  }
  $sd = [SumunNet5h]::Sddl($SvcName, 5)
  Add-Line "E865 [탐색] $when service_sd=$(Format-Sddl $sd)"
}
function Get-Leftovers {
  $svcKey = Test-Path $SvcKeyPath
  $wer = $null -ne (Get-ItemProperty -Path $WerKey -Name 'sumun-collector.exe' -ErrorAction SilentlyContinue)
  $procs = @(Get-Process -Name 'sumun', 'sumun-collector', 'sumun-svc' -ErrorAction SilentlyContinue).Count
  $null = & sc.exe query $SvcName; $q = $LASTEXITCODE
  return [pscustomobject]@{ ScQuery = $q; ServiceKey = $svcKey; Wer = $wer; Etw = (Get-EtwCount); Procs = $procs; Dir = (Test-Path $InstallDir) }
}
function Test-NoLeftovers($l) { return ($l.ScQuery -eq 1060 -and -not $l.ServiceKey -and -not $l.Wer -and $l.Etw -eq 0 -and $l.Procs -eq 0 -and -not $l.Dir) }

if (-not (Test-Path $setup)) { Add-Line "skipped: 설치 파일 없음($setup)"; $lines | Set-Content -Encoding utf8 $out; exit 3 }
$steps = Get-Steps
if ($steps.Count -lt 40) { Add-Line "skipped: STEPS 표를 읽지 못함(개수 $($steps.Count))"; $lines | Set-Content -Encoding utf8 $out; exit 3 }
Add-Line ("setup_time=" + (Get-Item $setup).LastWriteTime.ToString('s') + " step=$Step steps=$($steps.Count)")

if ($Step -eq 'install') {
  $null = & sc.exe query $SvcName; $before = $LASTEXITCODE
  if ($before -ne 1060) { Add-Line "skipped: 서비스가 이미 있음(sc query $before) — 새 설치 길이 아님. 바꾼 것 없음."; $lines | Set-Content -Encoding utf8 $out; exit 4 }
  Add-Line "E864 before sc_query=$before old_files=$(@(Get-ChildItem $InstallDir -ErrorAction SilentlyContinue).Count)"
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  $pid1 = Wait-Running 30
  $c = Get-RegConfig
  Add-Verdict 'E864-1 setup_exit_running' ($p.ExitCode -eq 0 -and $pid1 -gt 0) "exit=$(Expand-ExitCode $p.ExitCode) running_pid_found=$($pid1 -gt 0)"
  Add-Verdict 'E864-2 reg_config' (Test-RegConfig $c) (Format-Config $c)
  $w64 = Get-ItemProperty -Path $WerKey -Name 'sumun-collector.exe' -ErrorAction SilentlyContinue
  $w32 = Get-ItemProperty -Path $WerKey32 -Name 'sumun-collector.exe' -ErrorAction SilentlyContinue
  Add-Verdict 'E864-3 wer_64bit_only' ($null -ne $w64 -and $null -eq $w32) ("wer64=" + $(if ($w64) { $w64.'sumun-collector.exe' } else { '-' }) + " wer32=$($null -ne $w32)")
  Add-Line ("E864 files=" + ((Get-ChildItem $InstallDir -Name -ErrorAction SilentlyContinue | Sort-Object) -join ","))
  Add-KeySddls 'after_install'
  Add-Line "바꾼 것: sumun 설치(C:\Program Files\sumun), 서비스 sumun-collector 등록·시작, Parameters 키, WER 제외 값 — 다음 단계(-Step rest)에서 업데이트 뒤 제거합니다."
} else {
  if (-not (Test-Path $SvcKeyPath)) { Add-Line "skipped: 서비스가 없음 — install 단계를 먼저. 바꾼 것 없음."; $lines | Set-Content -Encoding utf8 $out; exit 4 }
  # E867 — SD 틀림 → 고정 줄 → 되돌림
  $orig = ((& sc.exe sdshow $SvcName) -join '').Trim()
  $weak = $orig -replace '^D:([A-Z]*)', 'D:$1(A;;DC;;;IU)'
  $restored = $false
  try {
    $null = & sc.exe sdset $SvcName $weak; $setWeak = $LASTEXITCODE
    $bad = Invoke-PipeProbe 15 { Get-EtwCount }
    $runBad = (Get-Service $SvcName).Status
    Add-Verdict 'E867-1 weak_sd_fixed_line' ($setWeak -eq 0 -and $bad.Hello -and $bad.Second -eq ('{"collector_error":"start","code":' + $ErrUnsafe + '}') -and "$runBad" -eq 'Running' -and $bad.Extra -eq 0) "sdset=$setWeak hello=$($bad.Hello) second=$($bad.Second) state=$runBad etw_attached=$($bad.Extra) error=$($bad.Error)"
  } finally {
    $null = & sc.exe sdset $SvcName $orig; $setBack = $LASTEXITCODE
    $restored = ($setBack -eq 0)
  }
  Start-Sleep -Seconds 2
  $good = Invoke-PipeProbe 15 { Get-EtwCount }
  $now = ((& sc.exe sdshow $SvcName) -join '').Trim()
  Add-Verdict 'E867-2 restored_recovers' ($restored -and (Test-PipeStarted $good) -and $good.Extra -ge 1 -and $now -eq $orig) "sdset_back=$setBack hello=$($good.Hello) second=$($good.Second) etw_attached=$($good.Extra) sd_same=$($now -eq $orig) error=$($good.Error)"

  # E868 [탐색] — S: 부분, 연결 3번 동안 4656
  $sPart = if ($orig -match '(S:.*)$') { $Matches[1] } else { '-' }
  $t0 = Get-Date
  for ($i = 0; $i -lt 3; $i++) { $null = Invoke-PipeProbe 10 }
  $n4656 = try { @(Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 4656; StartTime = $t0 } -ErrorAction Stop | Where-Object { $_.Message -like "*$SvcName*" }).Count } catch { "읽기 실패($($_.Exception.Message -replace '\s+', ' '))" }
  Add-Line "E868 [탐색] sacl=$sPart events_4656_for_service_during_3_connects=$n4656"

  # E869 — 업데이트
  $pidOld = Get-SvcPid
  $cfgOld = Get-RegConfig
  $parOld = Get-KeySddl $ParamsPath
  $secOld = Get-KeySddl $SecurityPath
  Add-KeySddls 'before_update'
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  $pidNew = Wait-Running 30 $pidOld
  $cfgNew = Get-RegConfig
  $parNew = Get-KeySddl $ParamsPath
  $secNew = Get-KeySddl $SecurityPath
  Add-KeySddls 'after_update'
  $h1 = (Get-FileHash (Join-Path $InstallDir 'sumun-collector.exe') -ErrorAction SilentlyContinue).Hash
  $h2 = (Get-FileHash $builtCollector -ErrorAction SilentlyContinue).Hash
  Add-Verdict 'E869-1 update' ($p.ExitCode -eq 0 -and $pidNew -gt 0 -and $null -ne $h1 -and $h1 -eq $h2) "exit=$(Expand-ExitCode $p.ExitCode) new_pid=$($pidNew -gt 0) hash_same=$($h1 -eq $h2) state=$((Get-Service $SvcName -ErrorAction SilentlyContinue).Status)"
  $parDp = ($parNew -match 'D:P\(' -and $parNew -notmatch 'D:PAI')
  Add-Verdict 'E869-2 config_same' ((Test-RegConfig $cfgNew) -and ((Format-Config $cfgNew) -eq (Format-Config $cfgOld)) -and $parNew -eq $parOld -and $parDp) "params_same=$($parNew -eq $parOld) params_D:P=$parDp security_same=$($secNew -eq $secOld) config=$(Format-Config $cfgNew)"
  Start-Sleep -Seconds 2
  $up = Invoke-PipeProbe 15 { Get-EtwCount }
  Add-Verdict 'E869-3 pipe_after_update' ((Test-PipeStarted $up) -and $up.Extra -ge 1) "hello=$($up.Hello) second=$($up.Second) etw_attached=$($up.Extra) error=$($up.Error)"

  # E870 — 제거(NSIS 제거기는 임시 복사본으로 다시 떠 곧 끝나므로, 시작부터 남은 것 0까지 60초까지 기다리며 시간을 잰다)
  $un = Join-Path $InstallDir 'uninstall.exe'
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $un -ArgumentList '/S' -Wait -PassThru
  $l = Get-Leftovers
  while ($sw.Elapsed.TotalSeconds -lt 60 -and -not (Test-NoLeftovers $l)) { Start-Sleep -Milliseconds 500; $l = Get-Leftovers }
  $secs = [math]::Round($sw.Elapsed.TotalSeconds, 1)
  $clean = Test-NoLeftovers $l
  Add-Verdict 'E870-1 uninstall_leftovers' ($p.ExitCode -eq 0 -and $clean -and $secs -le 10) "exit=$(Expand-ExitCode $p.ExitCode) seconds_to_clean=$(if ($clean) { $secs } else { "60초 넘음" }) sc_query=$($l.ScQuery) service_key=$($l.ServiceKey) wer=$($l.Wer) etw=$($l.Etw) procs=$($l.Procs) dir=$($l.Dir)"
  Add-Line "남은 것: 위 E870 줄(모두 없음이면 sumun이 설치되지 않은 상태). 서비스 SD는 E867에서 되돌린 뒤 제거로 함께 지워짐."
}
$lines | Set-Content -Encoding utf8 $out
