# NET-11 검토 실험(일반 권한, 읽기만): 서비스 키의 Group 값 세 모양(없음 / 빈 글자 / 값)을
# 레지스트리 읽기가 구별하는지, 같은 서비스를 SCM(sc qc)이 어떻게 보이는지 본다.
$root = 'HKLM:\SYSTEM\CurrentControlSet\Services'
$absent = 0; $empty = @(); $named = @()
foreach ($k in Get-ChildItem $root -ErrorAction SilentlyContinue) {
  $p = Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue
  if (-not $p) { continue }
  if ($p.PSObject.Properties.Name -contains 'Group') {
    if ($p.Group -eq '') { $empty += $k.PSChildName } else { $named += "$($k.PSChildName)=$($p.Group)" }
  } else { $absent++ }
}
"absent=$absent empty=$($empty.Count) named=$($named.Count)"
"empty: " + ($empty -join ',')
"named(first 3): " + (($named | Select-Object -First 3) -join ',')
foreach ($s in @($empty | Select-Object -First 1) + @('Spooler')) {
  $raw = & reg.exe query "HKLM\SYSTEM\CurrentControlSet\Services\$s" /v Group 2>&1 | Out-String
  "--- reg query $s /v Group"; $raw.Trim()
  "--- sc qc $s (LOAD_ORDER_GROUP)"; (& sc.exe qc $s | Select-String 'LOAD_ORDER_GROUP').ToString().Trim()
}
