# NET-1b 실측 E740~E742 — 관리자 PowerShell에서 실행(사용자 확인 뒤).
# LOCAL SERVICE 계정(S-1-5-19)으로 임시 예약 작업을 한 번 돌려 ETW 세션을 열고(세 공급자, .etl 파일), 그 사이 curl 1회.
# NET-1(E732)은 작업이 시작되기 전에 기다리기를 끝냈을 수 있어, 이번에는 결과 파일의 마지막 줄 "done"을 기다린다(최대 40초).
# PC를 잠깐 바꾸는 것: 예약 작업 sumun-net1b, 임시 폴더 C:\Windows\Temp\sumun-net1b-<난수>(LOCAL SERVICE 수정 권한), ETW 세션 sumun-net1b.
# 끝에 모두 지우고 남은 것을 출력한다(N38). 결과에 이 PC 주소를 내지 않는다(N40).
# 결과: %TEMP%\sumun-net1b-result.txt(Claude가 읽고 지움)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net1b-localservice.ps1
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }

$out = Join-Path $env:TEMP 'sumun-net1b-result.txt'
$lines = New-Object System.Collections.Generic.List[string]
$task = 'sumun-net1b'
$dir = Join-Path 'C:\Windows\Temp' ("sumun-net1b-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $dir | Out-Null
# LOCAL SERVICE에 이 폴더 수정 권한(상속)
icacls $dir /grant '*S-1-5-19:(OI)(CI)M' | Out-Null

@(
  '"Microsoft-Windows-Kernel-Network" 0x30 0x5'
  '"Microsoft-Windows-DNS-Client" 0xffffffffffffffff 0x5'
  '"Microsoft-Windows-Kernel-Process" 0x10 0x5'
) | Set-Content -Encoding ascii (Join-Path $dir 'prov.txt')
# 작업이 돌릴 명령(cmd). ping -n 5는 약 4초 기다림
@(
  '@echo off'
  "whoami > `"$dir\out.txt`" 2>&1"
  "logman create trace sumun-net1b -pf `"$dir\prov.txt`" -o `"$dir\ls.etl`" -ets >> `"$dir\out.txt`" 2>&1"
  "echo create_exit=%errorlevel% >> `"$dir\out.txt`""
  'ping -n 5 127.0.0.1 > nul'
  "logman stop sumun-net1b -ets >> `"$dir\out.txt`" 2>&1"
  "echo stop_exit=%errorlevel% >> `"$dir\out.txt`""
  "echo done >> `"$dir\out.txt`""
) | Set-Content -Encoding ascii (Join-Path $dir 'run.cmd')

$outTxt = Join-Path $dir 'out.txt'
try {
  $act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$dir\run.cmd`""
  $pr = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCALSERVICE' -LogonType ServiceAccount
  Register-ScheduledTask -TaskName $task -Action $act -Principal $pr -Force | Out-Null
  Start-ScheduledTask -TaskName $task
  # 세션이 열리기를 조금 기다린 뒤 curl 1회(이벤트를 만든다)
  Start-Sleep -Seconds 2
  & curl.exe -s -o NUL --noproxy '*' http://example.com/?sumun-net1b | Out-Null
  $deadline = (Get-Date).AddSeconds(40)
  while ((Get-Date) -lt $deadline) {
    if ((Test-Path $outTxt) -and ((Get-Content $outTxt -ErrorAction SilentlyContinue) -match '^done')) { break }
    Start-Sleep -Milliseconds 500
  }
  $info = Get-ScheduledTaskInfo -TaskName $task
  $lines.Add("task_last_result=$($info.LastTaskResult) last_run=$($info.LastRunTime.ToString('o'))")
  if (Test-Path $outTxt) {
    # whoami 줄은 계정 이름만(사용자 이름이 아님)
    $lines.Add("E740 local_service_output: " + ((Get-Content $outTxt) -join ' | '))
  } else {
    $lines.Add("E740 local_service_output: (out.txt 없음 — 작업이 cmd를 돌리지 못함)")
  }
  # E741: LOCAL SERVICE 세션이 남긴 .etl의 공급자별 이벤트 수
  $etl = Join-Path $dir 'ls.etl'
  if (Test-Path $etl) {
    $ev = @(Get-WinEvent -Path $etl -Oldest -ErrorAction SilentlyContinue)
    $lines.Add("E741 etl_bytes=$((Get-Item $etl).Length) events=$($ev.Count)")
    $ev | Group-Object ProviderName | ForEach-Object { $lines.Add("  provider=$($_.Name) events=$($_.Count)") }
    $curl = @($ev | Where-Object { $_.ProviderName -eq 'Microsoft-Windows-Kernel-Process' -and $_.Id -eq 1 -and $_.ToXml() -match 'curl\.exe' })
    $lines.Add("  curl_process_start_events=$($curl.Count)")
  } else {
    $lines.Add("E741 etl 없음")
  }
} finally {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  logman stop sumun-net1b -ets *> $null
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
}
# E742: 정리 확인
$taskLeft = [bool](Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)
$sessLeft = [bool](logman query -ets | Select-String -SimpleMatch 'sumun-net1b')
$dirLeft = Test-Path $dir
$tmpLeft = @(Get-ChildItem $env:TEMP -Filter 'sumun-net1b*' | Where-Object { $_.FullName -ne $out }).Count
$lines.Add("E742 task_left=$taskLeft session_left=$sessLeft dir_left=$dirLeft temp_other_files=$tmpLeft")
$lines | Set-Content -Encoding utf8 $out
$lines
