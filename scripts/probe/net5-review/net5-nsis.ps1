# [NET-5 검토] NSIS 시험 실행기(일반 권한). 바꾸는 곳: %TEMP%\sumun-net5-review-<무작위> 하나(끝에 지움). 커밋하지 않음.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5-review\net5-nsis.ps1
$ErrorActionPreference = 'Stop'
$mk = Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'
$src = $PSScriptRoot
$T = Join-Path $env:TEMP ('sumun-net5-review-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $T, "$T\a", "$T\d", "$T\lock", "$T\bin" | Out-Null
function Build($nsi, $out, $defs) {
  $args = @('/V1') + ($defs | ForEach-Object { "/D$_" }) + @("/DOUT=$out", (Join-Path $src $nsi))
  & $mk @args | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "makensis $nsi 실패 $LASTEXITCODE" }
}
function Run($exe, $argline, $sec) {
  $p = Start-Process -FilePath $exe -ArgumentList $argline -PassThru -WindowStyle Hidden
  if (-not $p.WaitForExit($sec * 1000)) { $p.Kill(); return 'timeout' }
  return $p.ExitCode
}
try {
  Build 'marker.nsi' "$T\a\sc.exe" @()
  Build 'sleeper.nsi' "$T\lock\sleeper.exe" @()
  Copy-Item "$T\a\sc.exe" "$T\bin\new.bin"
  Build 'probe.nsi' "$T\a\setup.exe" @('MODE=exec', "LOCKDIR=$T\lock", "NEWFILE=$T\bin\new.bin")
  Build 'probe.nsi' "$T\d\setup.exe" @('MODE=none', "LOCKDIR=$T\lock", "NEWFILE=$T\bin\new.bin")
  Build 'probe.nsi' "$T\lock\..\bin\setup-lock.exe" @('MODE=lock', "LOCKDIR=$T\lock", "NEWFILE=$T\bin\new.bin")

  # ② 이름만 쓴 sc.exe: 설치기 폴더에 심은 sc.exe가 도는가 (현재 폴더는 $T\d — 설치기 폴더와 다르게)
  Push-Location "$T\d"
  Write-Output ("2.run_exit = " + (Run "$T\a\setup.exe" '/S' 60))
  Pop-Location
  Write-Output '2.marker:'
  if (Test-Path "$T\marker.txt") { Get-Content "$T\marker.txt" -Encoding Unicode | ForEach-Object { "   $_" } } else { '   (none)' }

  # ① /D= 모양
  $forms = @(
    'C:\Program Files\sumun',
    'c:/program files/SUMUN',
    'C:\PROGRA~1\sumun',
    'C:\Program Files\..\Users\Public\sumun',
    'C:\Program Files\sumun\.',
    'C:\Program Files\sumun. ',
    '\\?\C:\Program Files\sumun',
    'sumun-rel',
    '"C:\Program Files\sumun"',
    'D:\sumun'
  )
  foreach ($f in $forms) {
    Write-Output ("1.form [" + $f + "] exit=" + (Run "$T\d\setup.exe" "/S /D=$f" 30))
  }
  Write-Output ("1.form [none] exit=" + (Run "$T\d\setup.exe" "/S" 30))
  # /D= 가 마지막이 아닐 때
  Write-Output ("1.form [D_not_last] exit=" + (Run "$T\d\setup.exe" "/D=C:\x /S" 30))

  # ③ 잠긴 실행 파일 덮어쓰기(조용한 설치)
  $sl = Start-Process -FilePath "$T\lock\sleeper.exe" -PassThru -WindowStyle Hidden
  Start-Sleep -Milliseconds 800
  $before = (Get-FileHash "$T\lock\sleeper.exe").Hash
  $sw = [Diagnostics.Stopwatch]::StartNew()
  Write-Output ("3.lock_run_exit = " + (Run "$T\bin\setup-lock.exe" '/S' 60) + " ms=" + $sw.ElapsedMilliseconds)
  $after = (Get-FileHash "$T\lock\sleeper.exe").Hash
  Write-Output ("3.file_changed = " + ($before -ne $after))
  Write-Output ("3.sleeper_alive = " + (-not $sl.HasExited))
  $sl.WaitForExit(30000) | Out-Null

  Write-Output '1-3.log:'
  if (Test-Path "$T\log.txt") { Get-Content "$T\log.txt" -Encoding Unicode | ForEach-Object { "   $_" } }
} finally {
  Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($T) } | ForEach-Object { $_.Kill() }
  Start-Sleep -Milliseconds 500
  Remove-Item -LiteralPath $T -Recurse -Force -ErrorAction SilentlyContinue
  Write-Output ("9.cleanup_left = " + (Test-Path -LiteralPath $T))
  Write-Output ("9.default_instdir_left = " + (Test-Path -LiteralPath (Join-Path $env:TEMP 'sumun-net5-default')))
}
