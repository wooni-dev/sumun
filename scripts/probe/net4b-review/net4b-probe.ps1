# [NET-4b 검토] 일반 권한 실험(읽기·임시 폴더만). 커밋하지 않음 — 근거로 쓰려면 작업자가 [NET-4b] 실측 커밋으로 남긴다(O55).
# 만드는 것: %TEMP%\sumun-net4b-review-<무작위> 폴더(끝에 지움). 레지스트리·서비스·시스템 설정·바깥 연결 없음, 관리자 요청 없음.
# 판 기록(O76):
#  - 1회차: 디렉터리 정션·파일 심볼릭 링크 단계가 있었고, 심볼릭 링크 명령의 stderr가 $ErrorActionPreference=Stop에서 끝냄 오류가 되어 멈춤(정리는 손으로 — 남은 것 0).
#  - 2회차: 그 줄만 Continue로 감쌈. 그러나 BOM 없는 UTF-8이라 Windows PowerShell 5.1이 ANSI(CP949)로 읽어 한국어로 끝나는 주석 줄이 다음 줄을 삼킴
#    ('1.long' 줄 빠짐, ② 단계 변수 비어 멈춤). 정션·심볼릭 링크 결과(①)는 2회차 출력이 근거(net4b-cases 머리).
#  - 3회차(이 판): 링크 만드는 단계를 뺐다(저장소 hook INFRA-26b가 링크 만들기 글자를 막음 — 대화 명령 기준. 다시 돌리지 않음).
#    BOM 있는 UTF-8로 저장. 정션 다시 걸기(옛 ③)는 하지 않음.
# ① 앱의 "앱 옆 sumun-collector.exe" 기대 경로는 std::env::current_exe(= GetModuleFileNameW(NULL))에서 나온다 [추측: Rust 표준 구현].
#    같은 API를 부르는 작은 exe를 긴 이름·짧은 이름(8.3)·상대 경로로 띄워 돌려받는 경로를 본다.
# ② 실행 중에 그 exe가 든 폴더 이름을 바꿀 수 있는지, 바꾼 뒤 GetModuleFileNameW가 옛 경로를 주는지, 옛 경로 자리에 새 폴더·파일을 만들 수 있는지.
# ④ 빌드된 target\{debug,release}\sumun.exe의 글자(읽기만).
$ErrorActionPreference = 'Stop'
$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
$root = Join-Path $env:TEMP "sumun-net4b-review-$id"
$long = Join-Path $root 'Long Folder Name For Exe Test'
New-Item -ItemType Directory $long | Out-Null
$exe = Join-Path $long 'probe-module-name.exe'
function Out([string]$k, [string]$v) { Write-Output ("{0} = {1}" -f $k, $v.Replace($root, '<ROOT>').Replace($env:USERNAME, '<U>')) }

$src = @'
using System; using System.Runtime.InteropServices; using System.Text; using System.IO; using System.Threading;
public static class P {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint GetModuleFileNameW(IntPtr h, StringBuilder b, uint n);
  static string Me() { var sb = new StringBuilder(32768); GetModuleFileNameW(IntPtr.Zero, sb, 32768); return sb.ToString(); }
  public static int Main(string[] a) {
    Console.WriteLine(Me()); Console.Out.Flush();
    if (a.Length > 0) { while (!File.Exists(a[0])) Thread.Sleep(50); Console.WriteLine(Me()); }
    return 0;
  }
}
'@
Add-Type -TypeDefinition $src -OutputAssembly $exe -OutputType ConsoleApplication
Copy-Item $exe (Join-Path $long 'sumun-collector.exe')

# ① 여러 길 (end)
Out '1.long' ((& $exe) -join '|')
$short = (New-Object -ComObject Scripting.FileSystemObject).GetFile($exe).ShortPath
Out '1.short_path' $short
Out '1.short' ((& $short) -join '|')
Push-Location $long
try { Out '1.relative(cwd=long)' ((& .\probe-module-name.exe) -join '|') } finally { Pop-Location }

# ② 실행 중 폴더 이름 바꾸기 (end)
$flag = Join-Path $root 'flag-rename'
$outf = Join-Path $root 'out-rename.txt'
$p = Start-Process -FilePath $exe -ArgumentList "`"$flag`"" -RedirectStandardOutput $outf -NoNewWindow -PassThru
$t0 = Get-Date; while (((Get-Item $outf -ErrorAction SilentlyContinue).Length -lt 2) -and ((Get-Date) - $t0).TotalSeconds -lt 10) { Start-Sleep -Milliseconds 50 }
$rn = 'ok'; try { Rename-Item -LiteralPath $long -NewName 'Renamed Folder' } catch { $rn = "fail:$($_.Exception.Message.Split([Environment]::NewLine)[0])" }
Out '2.rename_running_dir' $rn
$recreate = 'n/a'
if ($rn -eq 'ok') {
  try { New-Item -ItemType Directory $long | Out-Null; Set-Content -Path (Join-Path $long 'sumun-collector.exe') -Value 'planted' -Encoding ascii; $recreate = 'ok' } catch { $recreate = "fail:$($_.Exception.Message)" }
}
Out '2.recreate_old_path_with_planted_collector' $recreate
Set-Content -Path $flag -Value 'go'
$p.WaitForExit(10000) | Out-Null
Out '2.module_name_before|after' ((Get-Content $outf) -join '|')
Out '2.old_path_collector_now' ((Get-Content (Join-Path $long 'sumun-collector.exe') -ErrorAction SilentlyContinue) -join '')

# ④ 빌드 글자 (end)
$words = 'SUMUN_TEST_COLLECTOR_PIPE', 'sumun-collector.exe', 'GetNamedPipeServerProcessId', 'QueryServiceStatusEx', 'StartServiceW', 'ShellExecuteW', 'CreateServiceW', 'SUMUN_TEST_SYSPROXY'
$repo = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
foreach ($k in 'debug', 'release') {
  $f = Join-Path $repo "target\$k\sumun.exe"
  if (-not (Test-Path $f)) { Out "4.strings[$k]" 'missing'; continue }
  $text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($f))
  $parts = foreach ($w in $words) { "$w=" + ([regex]::Matches($text, [regex]::Escape($w))).Count }
  Out "4.strings[$k sumun.exe $((Get-Item $f).LastWriteTime.ToString('s'))]" ($parts -join ' ')
}

# 정리 (end)
Remove-Item -LiteralPath $root -Recurse -Force
Out 'cleanup.temp_dir_left' ([string](Test-Path $root))
Out 'cleanup.probe_processes_left' ([string]@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*sumun-net4b-review*" }).Count)
