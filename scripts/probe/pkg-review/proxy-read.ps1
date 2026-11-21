# [PKG 검토] 실측(읽기만): 시스템 프록시 설정이 저장되는 곳을 모두 읽어 보인다. 아무 값도 쓰지 않는다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/pkg-review/proxy-read.ps1
$is = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$p = Get-ItemProperty $is
"HKCU 값: ProxyEnable=$($p.ProxyEnable) ProxyServer=[$($p.ProxyServer)] ProxyOverride=[$($p.ProxyOverride)] AutoConfigURL=[$($p.AutoConfigURL)] AutoDetect=[$($p.AutoDetect)]"
$conn = Get-ItemProperty "$is\Connections" -ErrorAction SilentlyContinue
foreach ($name in ($conn.PSObject.Properties | Where-Object { $_.Value -is [byte[]] } | ForEach-Object Name)) {
  $b = [byte[]]$conn.$name
  $ver = [BitConverter]::ToUInt32($b, 4)
  $flags = [BitConverter]::ToUInt32($b, 8)
  $o = 12
  $len = [BitConverter]::ToUInt32($b, $o); $o += 4
  $srv = [Text.Encoding]::ASCII.GetString($b, $o, $len); $o += $len
  $len = [BitConverter]::ToUInt32($b, $o); $o += 4
  $byp = [Text.Encoding]::ASCII.GetString($b, $o, $len); $o += $len
  $len = [BitConverter]::ToUInt32($b, $o); $o += 4
  $pac = [Text.Encoding]::ASCII.GetString($b, $o, $len)
  # 플래그: 1 직접, 2 프록시, 4 PAC 주소, 8 자동 감지
  "연결 [$name] 길이=$($b.Length) 버전=$ver 플래그=0x{0:X}(직접={1} 프록시={2} PAC={3} 자동감지={4}) 서버=[$srv] 예외=[$byp] PAC=[$pac]" -f $flags, [bool]($flags -band 1), [bool]($flags -band 2), [bool]($flags -band 4), [bool]($flags -band 8)
}
$pol = Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
"HKLM 정책 ProxySettingsPerUser=[$($pol.ProxySettingsPerUser)] (없거나 1이면 사용자별, 0이면 머신 공통 HKLM)"
$m = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
"HKLM 값: ProxyEnable=[$($m.ProxyEnable)] ProxyServer=[$($m.ProxyServer)]"
$wh = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Internet Settings\Connections' -ErrorAction SilentlyContinue
"WinHTTP(HKLM Connections\WinHttpSettings) 길이=[$(if ($wh.WinHttpSettings) { $wh.WinHttpSettings.Length } else { '없음' })]"
"환경 변수: HTTP_PROXY=[$env:HTTP_PROXY] HTTPS_PROXY=[$env:HTTPS_PROXY] ALL_PROXY=[$env:ALL_PROXY] NO_PROXY=[$env:NO_PROXY]"
$run = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
"HKCU Run 의 sumun 항목: [$(($run.PSObject.Properties | Where-Object { $_.Name -match 'sumun' } | ForEach-Object Name) -join ',')]"
"Uninstall 의 sumun 항목: [$((Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match 'sumun' } | ForEach-Object PSChildName) -join ',')]"
