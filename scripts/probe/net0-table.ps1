# NET-0 실측 E724·E725 — 일반 권한으로 Windows 연결 표(Get-NetTCPConnection)를 1초마다 읽어
# 프록시를 거치지 않는 연결이 프로그램별로 얼마나 보이는지 본다. 바꾸는 것 없음(읽기만).
# 실행: powershell -NoProfile -File scripts/probe/net0-table.ps1
param([int]$Seconds = 30, [int]$CurlCount = 10)

function Test-Public([string]$ip) {
  if ($ip -match '^::ffff:(\d+\.\d+\.\d+\.\d+)$') { $ip = $Matches[1] }
  if ($ip -match '^(127\.|10\.|192\.168\.|169\.254\.|0\.)') { return $false }
  if ($ip -match '^172\.(1[6-9]|2\d|3[01])\.') { return $false }
  if ($ip -eq '::1' -or $ip -eq '::' -or $ip -match '^(fe80|fc|fd)') { return $false }
  return $true
}

# 프록시 없이 curl을 3초 간격으로 CurlCount번(짧은 연결) — 연결 표가 짧은 연결을 잡는지(E725)
$curlJob = Start-Job -ScriptBlock {
  param($n)
  for ($i = 0; $i -lt $n; $i++) {
    & curl.exe -s -o NUL --noproxy '*' http://example.com | Out-Null
    Start-Sleep -Seconds 3
  }
} -ArgumentList $CurlCount

$seen = @{}        # "프로그램|원격주소:포트" → 처음 본 폴링 번호
$curlPolls = 0
for ($t = 0; $t -lt $Seconds; $t++) {
  $names = @{}
  Get-Process | ForEach-Object { $names[$_.Id] = $_.ProcessName }
  $rows = Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue |
    Where-Object { Test-Public $_.RemoteAddress }
  $curlHere = $false
  foreach ($r in $rows) {
    $name = $names[[int]$r.OwningProcess]
    if (-not $name) { $name = "(pid $($r.OwningProcess))" }
    if ($name -eq 'curl') { $curlHere = $true }
    $key = "$name|$($r.RemoteAddress):$($r.RemotePort)"
    if (-not $seen.ContainsKey($key)) { $seen[$key] = $t }
  }
  if ($curlHere) { $curlPolls++ }
  Start-Sleep -Seconds 1
}
Wait-Job $curlJob | Out-Null; Remove-Job $curlJob

$progs = $seen.Keys | ForEach-Object { ($_ -split '\|')[0] } | Sort-Object -Unique
$remotes = $seen.Keys | ForEach-Object { ($_ -split '\|')[1] -replace ':\d+$', '' } | Sort-Object -Unique
"seconds=$Seconds curl_runs=$CurlCount"
"programs=$($progs.Count) remote_addresses=$($remotes.Count) pairs=$($seen.Count)"
"curl_seen_polls=$curlPolls"
"--- 프로그램별 원격 주소 수"
$seen.Keys | Group-Object { ($_ -split '\|')[0] } | Sort-Object Count -Descending |
  ForEach-Object { "{0,-30} {1}" -f $_.Name, $_.Count }
