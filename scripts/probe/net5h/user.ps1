# [NET-5h] 실측 E866 — 일반 권한 PowerShell에서(관리자 창이면 거부: 거부 확인 명령이 실제로 서비스를 멈추므로).
# admin.ps1 -Step install 뒤에 실행. 바꾸는 것 없음(거부되어야 하는 명령만 시도 — 받아들여지면 그 자체가 FAIL).
# ① 서비스 DACL ACE = 계획 ② 주인 ∈ {SY, BA}(net5b S7) ③ Parameters SD = 계획·링크 아님·하위 키 0(I12·I13)
# ④ 일반 사용자 sc stop·config·control·sdset 거부 5(I8·F21) ⑤ 설치 폴더 쓰기 계열 0·주인(I31) ⑥ 파이프 판 줄 + 시작됨(S12·S13·I29·I33) ⑦ 연결 중 sumun-collector- ETW 세션 ≥ 1(net5f T13)
# NET-5d user.ps1과 같은 검사 + ⑦. 등록 값·SDDL 읽기는 net5h/scmsec.ps1.
# 결과: %TEMP%\sumun-net5h-user-<yyyyMMdd-HHmmss>.txt — 실행마다 새 파일
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5h\user.ps1
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin) { Write-Output "일반(관리자 아닌) PowerShell에서 실행해야 합니다."; exit 2 }
. (Join-Path $PSScriptRoot 'scmsec.ps1')
$out = Join-Path $env:TEMP ('sumun-net5h-user-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.txt')
$lines = New-Object System.Collections.Generic.List[string]
$all = $true
function Add-Verdict([string]$name, [bool]$ok, [string]$detail) { if (-not $ok) { $script:all = $false }; $script:lines.Add("$name $(if ($ok) { 'OK' } else { 'FAIL' }) $detail") }

# ①·②
$sd = [SumunNet5h]::Sddl($SvcName, 5)
if ($sd -like 'ERR:*') {
  Add-Verdict 'E866-1 service_dacl' $false $sd
  Add-Verdict 'E866-2 service_owner' $false $sd
} else {
  Add-Verdict 'E866-1 service_dacl' ((Get-AceKeys $sd) -eq (Get-AceKeys $PlanServiceSddl)) ("got=" + ($sd -replace 'O:[^D]*', '' -replace [regex]::Escape($SvcSid), 'svc'))
  $own = Get-OwnerSid $sd
  Add-Verdict 'E866-2 service_owner' ($own -in @('S-1-5-18', 'S-1-5-32-544')) ("owner=" + (Get-SidLabel $own))
}

# ③
try {
  $acl = Get-Acl -Path $ParamsPath -ErrorAction Stop
  $psd = $acl.Sddl
  $k = Get-Item -Path $ParamsPath -ErrorAction Stop
  $link = $null -ne (Get-ItemProperty -Path $ParamsPath -Name SymbolicLinkValue -ErrorAction SilentlyContinue)
  $ok = ((Get-AceKeys $psd) -eq (Get-AceKeys $PlanParamsSddl)) -and ((Get-OwnerSid $psd) -eq 'S-1-5-32-544') -and $acl.AreAccessRulesProtected -and (-not $link) -and ($k.SubKeyCount -eq 0)
  Add-Verdict 'E866-3 parameters_key' $ok ("sddl=" + ($psd -replace [regex]::Escape($SvcSid), 'svc') + " protected=$($acl.AreAccessRulesProtected) link=$link subkeys=$($k.SubKeyCount) values=" + (($k.GetValueNames() | Sort-Object) -join ','))
} catch {
  Add-Verdict 'E866-3 parameters_key' $false ("error=" + ($_.Exception.Message -replace '\s+', ' '))
}

# ④ (받아들여지면 서비스가 멈추거나 같은 값이 다시 쓰일 뿐 — 그 자체가 FAIL)
$codes = [ordered]@{}
$null = & sc.exe stop $SvcName; $codes.stop = $LASTEXITCODE
$null = & sc.exe config $SvcName start= auto; $codes.config = $LASTEXITCODE
$null = & sc.exe control $SvcName 200; $codes.control = $LASTEXITCODE
$cur = ((& sc.exe sdshow $SvcName) -join '').Trim()
$dOnly = ($cur -replace 'S:.*$', '')
$null = & sc.exe sdset $SvcName $dOnly; $codes.sdset = $LASTEXITCODE
Add-Verdict 'E866-4 user_denied' (@($codes.Values | Where-Object { $_ -ne 5 }).Count -eq 0) (($codes.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ' ')

# ⑤
$bad = @('S-1-5-4', 'S-1-5-11', 'S-1-5-32-545', 'S-1-5-19', $SvcSid, 'S-1-1-0')
$writeMask = 0x2 -bor 0x4 -bor 0x10 -bor 0x40 -bor 0x100 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x10000000 -bor 0x40000000
$okOwners = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
$items = @()
if (Test-Path $InstallDir) { $items = @(Get-Item $InstallDir) + @(Get-ChildItem -Path $InstallDir -Recurse -Force) }
$hits = New-Object System.Collections.Generic.List[string]
foreach ($it in $items) {
  $a = Get-Acl -Path $it.FullName
  $o = $a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
  if ($o -notin $okOwners) { $hits.Add("$($it.Name):owner=$(Get-SidLabel $o)") }
  foreach ($r in $a.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) {
    if ($r.AccessControlType -ne 'Allow') { continue }
    if ($r.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
    if ($r.IdentityReference.Value -in $bad -and ([int]$r.FileSystemRights -band $writeMask)) { $hits.Add("$($it.Name):$(Get-SidLabel $r.IdentityReference.Value)=0x{0:X}" -f [int]$r.FileSystemRights) }
  }
}
Add-Verdict 'E866-5 install_dir_acl' ($items.Count -ge 3 -and $hits.Count -eq 0) ("items=$($items.Count) hits=" + $(if ($hits.Count) { $hits -join ',' } else { '0' }))

# ⑥·⑦
$p = Invoke-PipeProbe 15 { Get-EtwCount }
Add-Verdict 'E866-6 pipe_started' (Test-PipeStarted $p) ("hello=$($p.Hello) second=$($p.Second) error=$($p.Error)")
Add-Verdict 'E866-7 etw_attached' ($p.Extra -ge 1) ("etw_attached=$($p.Extra)")

$lines.Add("E866 all=$(if ($all) { 'OK' } else { 'FAIL' }) service_state=$((Get-Service $SvcName -ErrorAction SilentlyContinue).Status)")
$lines | Set-Content -Encoding utf8 $out
$lines
