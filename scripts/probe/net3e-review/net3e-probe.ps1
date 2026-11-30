# [NET-3e 검토] 레지스트리 기록 장소 실험(일반 권한, 읽기 위주).
# 바꾸는 것: HKCU\Software\sumun-net3e-review-<무작위> 아래만(끝에 지움). HKLM은 "만들기 시도"만 하고 성공하면 즉시 지움.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3e-review\net3e-probe.ps1
$ErrorActionPreference = 'Continue'
function Out-Line($k, $v) { Write-Output ("{0} = {1}" -f $k, $v) }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class R {
  public static readonly UIntPtr HKCU = new UIntPtr(0x80000001u);
  public static readonly UIntPtr HKLM = new UIntPtr(0x80000002u);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegCreateKeyExW(UIntPtr h, string sub, int res, string cls, int opt, int sam, IntPtr sa, out UIntPtr r, out int disp);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegOpenKeyExW(UIntPtr h, string sub, int opt, int sam, out UIntPtr r);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegSetValueExW(UIntPtr h, string name, int res, int type, byte[] data, int len);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegQueryValueExW(UIntPtr h, string name, IntPtr res, out int type, byte[] data, ref int len);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegGetValueW(UIntPtr h, string sub, string name, int flags, out int type, byte[] data, ref int len);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegDeleteTreeW(UIntPtr h, string sub);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegDeleteKeyW(UIntPtr h, string sub);
  [DllImport("advapi32.dll")] public static extern int RegCloseKey(UIntPtr h);
  [DllImport("advapi32.dll")] public static extern int RegFlushKey(UIntPtr h);
  [DllImport("ntdll.dll")] public static extern int NtDeleteKey(UIntPtr h);
  public const int KEY_READ = 0x20019, KEY_ALL = 0xF003F, KEY_SET_VALUE = 0x2, KEY_CREATE_SUB_KEY = 0x4, KEY_CREATE_LINK = 0x20, KEY_QUERY_VALUE = 0x1, DELETE = 0x10000;
  public const int REG_OPTION_VOLATILE = 1, REG_OPTION_CREATE_LINK = 2, REG_OPTION_OPEN_LINK = 8;
  public static string Hex(byte[] b, int n) { var s = new System.Text.StringBuilder(); for (int i = 0; i < n && i < 48; i++) s.Append(b[i].ToString("x2")); if (n > 48) s.Append("..."); return s.ToString(); }
  // raw 읽기: 크기 질문 → 읽기
  public static string Raw(UIntPtr k, string name) {
    int t, n = 0; int r = RegQueryValueExW(k, name, IntPtr.Zero, out t, null, ref n);
    if (r != 0) return "size_err=" + r;
    var b = new byte[n]; int r2 = RegQueryValueExW(k, name, IntPtr.Zero, out t, b, ref n);
    return "rc=" + r2 + " type=" + t + " len=" + n + " bytes=" + Hex(b, n);
  }
  // RegGetValue로 형을 강제해 읽기
  public static string Get(UIntPtr k, string name, int flags) {
    int t, n = 0; int r = RegGetValueW(k, null, name, flags, out t, null, ref n);
    if (r != 0) return "size_err=" + r;
    var b = new byte[n]; int r2 = RegGetValueW(k, null, name, flags, out t, b, ref n);
    return "rc=" + r2 + " type=" + t + " len=" + n + " bytes=" + Hex(b, n);
  }
}
'@

$rand = -join ((48..57) + (97..102) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$base = "Software\sumun-net3e-review-$rand"
Out-Line '0.base' "HKCU\$base"
Out-Line '0.whoami' ((whoami /groups /fo csv | ConvertFrom-Csv | Where-Object { $_.'Group Name' -match 'Mandatory Label' }).'Group Name')

# ---- 1. HKLM 서비스 키 ACL(읽기만) ----
foreach ($p in @('SYSTEM\CurrentControlSet\Services', 'SYSTEM\CurrentControlSet\Services\EventLog', 'SYSTEM\CurrentControlSet\Services\EventLog\Parameters', 'SYSTEM\CurrentControlSet\Services\Dnscache', 'SYSTEM\CurrentControlSet\Services\Dnscache\Parameters')) {
  try { Out-Line "1.sddl[$p]" ((Get-Acl -Path "Registry::HKEY_LOCAL_MACHINE\$p").Sddl) } catch { Out-Line "1.sddl[$p]" "ERR $($_.Exception.GetType().Name)" }
}
Out-Line '1.sumun_collector_key_exists' (Test-Path 'Registry::HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\sumun-collector')
# 서비스 SID(S-1-5-80-)에 쓰기 ACE를 준 기존 서비스 키·Parameters 키 세기
$svcRoot = 'Registry::HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services'
$cnt = @{ keys = 0; read_err = 0; svcsid_write_on_service_key = 0; svcsid_write_on_parameters = 0; params_exist = 0 }
$examples = @()
foreach ($k in Get-ChildItem $svcRoot -ErrorAction SilentlyContinue) {
  $cnt.keys++
  try { $s = (Get-Acl -Path $k.PSPath -ErrorAction Stop).Sddl } catch { $cnt.read_err++; continue }
  if ($s -match '\(A;[^;]*;[^;]*(KA|KW|GA|GW|0x[0-9a-fA-F]+)[^;]*;;;S-1-5-80-') { $cnt.svcsid_write_on_service_key++; if ($examples.Count -lt 3) { $examples += "svc:" + $k.PSChildName + " " + $s } }
  $pp = Join-Path $k.PSPath 'Parameters'
  if (Test-Path $pp) {
    $cnt.params_exist++
    try { $ps = (Get-Acl -Path $pp -ErrorAction Stop).Sddl } catch { continue }
    if ($ps -match '\(A;[^;]*;[^;]*(KA|KW|GA|GW|0x[0-9a-fA-F]+)[^;]*;;;S-1-5-80-') { $cnt.svcsid_write_on_parameters++; if ($examples.Count -lt 6) { $examples += "par:" + $k.PSChildName + " " + $ps } }
  }
}
Out-Line '1.service_key_scan' (($cnt.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ')
$examples | ForEach-Object { Out-Line '1.example' $_ }

# ---- 2. 일반 사용자가 HKLM 서비스 키 아래 만들기(실패해야 정상) ----
foreach ($sub in @('SYSTEM\CurrentControlSet\Services\sumun-collector', ('SYSTEM\CurrentControlSet\Services\EventLog\sumun-net3e-review-' + $rand))) {
  $h = [UIntPtr]::Zero; $d = 0
  $r = [R]::RegCreateKeyExW([R]::HKLM, $sub, 0, $null, 0, [R]::KEY_CREATE_SUB_KEY, [IntPtr]::Zero, [ref]$h, [ref]$d)
  Out-Line "2.create_hklm[$sub]" "rc=$r"
  if ($r -eq 0) { [R]::RegCloseKey($h) | Out-Null; Out-Line "2.UNEXPECTED_cleanup" ([R]::RegDeleteKeyW([R]::HKLM, $sub)) }
}
# 쓰기 권한으로 열기(실패해야 정상)
$h = [UIntPtr]::Zero
Out-Line '2.open_eventlog_params_set_value' ([R]::RegOpenKeyExW([R]::HKLM, 'SYSTEM\CurrentControlSet\Services\EventLog\Parameters', 0, [R]::KEY_SET_VALUE, [ref]$h))
if ($h -ne [UIntPtr]::Zero) { [R]::RegCloseKey($h) | Out-Null }
# LOCAL SERVICE 하이브(HKU\S-1-5-19) ACL — 서비스가 HKCU를 쓰면 여기
foreach ($p in 'S-1-5-19', 'S-1-5-19\Software') {
  try { $hk = [Microsoft.Win32.Registry]::Users.OpenSubKey($p); if ($null -eq $hk) { Out-Line "2.sddl[HKU\$p]" 'not_found' } else { Out-Line "2.sddl[HKU\$p]" ($hk.GetAccessControl().GetSecurityDescriptorSddlForm('Owner,Access')); $hk.Close() } } catch { Out-Line "2.sddl[HKU\$p]" "ERR $($_.Exception.GetType().Name) $($_.Exception.Message)" }
}

# ---- 3. HKCU 임시 키: 값 형·모양 ----
$k = [UIntPtr]::Zero; $disp = 0
$r = [R]::RegCreateKeyExW([R]::HKCU, $base, 0, $null, 0, [R]::KEY_ALL, [IntPtr]::Zero, [ref]$k, [ref]$disp)
Out-Line '3.create_temp' "rc=$r disp=$disp"
$u = [Text.Encoding]::Unicode
function Set-Raw($name, $type, [byte[]]$b) { [R]::RegSetValueExW($k, $name, 0, $type, $b, $b.Length) }
$good = 'sumun-collector-1234-0a1b2c3d'
# 3a 정상 MULTI_SZ
Out-Line '3a.set' (Set-Raw 'm_ok' 7 ($u.GetBytes("$good`0sumun-collector-5-01234567`0`0")))
# 3b 끝 NUL 두 개 없음
Out-Line '3b.set' (Set-Raw 'm_noterm' 7 ($u.GetBytes("$good")))
# 3c 중간 빈 글자(첫 빈 글자 뒤는 목록 끝으로 보는 판독기가 있음)
Out-Line '3c.set' (Set-Raw 'm_empty_mid' 7 ($u.GetBytes("$good`0`0EventLog-System`0`0")))
# 3d 홀수 길이
$odd = $u.GetBytes("$good`0`0") + [byte]0x41
Out-Line '3d.set' (Set-Raw 'm_odd' 7 $odd)
# 3e 길이 0
Out-Line '3e.set' (Set-Raw 'm_zero' 7 ([byte[]]@()))
# 3f 형이 다름(REG_SZ·REG_BINARY·REG_EXPAND_SZ·REG_DWORD·REG_LINK·REG_NONE·정의 안 된 형 0x1234)
Out-Line '3f.set_sz' (Set-Raw 'v_sz' 1 ($u.GetBytes("$good`0")))
Out-Line '3f.set_bin' (Set-Raw 'v_bin' 3 ($u.GetBytes("$good`0`0")))
Out-Line '3f.set_expand' (Set-Raw 'v_expand' 2 ($u.GetBytes("sumun-collector-%NUMBER_OF_PROCESSORS%-0a1b2c3d`0")))
Out-Line '3f.set_link_type_value' (Set-Raw 'v_linktype' 6 ($u.GetBytes("$good")))
Out-Line '3f.set_none' (Set-Raw 'v_none' 0 ($u.GetBytes("$good`0`0")))
Out-Line '3f.set_weird_type' (Set-Raw 'v_weird' 0x1234 ($u.GetBytes("$good`0`0")))
foreach ($n in 'm_ok', 'm_noterm', 'm_empty_mid', 'm_odd', 'm_zero', 'v_sz', 'v_bin', 'v_expand', 'v_linktype', 'v_none', 'v_weird') {
  Out-Line "3.raw[$n]" ([R]::Raw($k, $n))
  # RRF_RT_REG_MULTI_SZ = 0x20
  Out-Line "3.get_multi[$n]" ([R]::Get($k, $n, 0x20))
}
# REG_EXPAND_SZ: RegGetValue 기본(펼침) vs RRF_NOEXPAND(0x10000000), RRF_RT_REG_SZ=0x2 / RRF_RT_REG_EXPAND_SZ=0x4
Out-Line '3.get_expand_rt_sz_default' ([R]::Get($k, 'v_expand', 0x2))
Out-Line '3.get_expand_rt_expand_noexpand' ([R]::Get($k, 'v_expand', 0x4 -bor 0x10000000))
$val = (Get-Item "Registry::HKEY_CURRENT_USER\$base").GetValue('v_expand')
Out-Line '3.dotnet_getvalue_expand' $val
# .NET이 MULTI_SZ를 어떻게 읽는지(빈 글자 중간)
$mv = (Get-Item "Registry::HKEY_CURRENT_USER\$base").GetValue('m_empty_mid')
Out-Line '3.dotnet_multi_empty_mid' (($mv | ForEach-Object { "[$_]" }) -join ',')
# 값 이름 대소문자
Out-Line '3g.set_upper' (Set-Raw 'LastSessions' 7 ($u.GetBytes("a`0`0")))
Out-Line '3g.set_lower' (Set-Raw 'lastsessions' 7 ($u.GetBytes("b`0`0")))
Out-Line '3g.value_count_after_case' ((Get-Item "Registry::HKEY_CURRENT_USER\$base").GetValueNames() | Where-Object { $_ -ieq 'lastsessions' }).Count
Out-Line '3g.raw' ([R]::Raw($k, 'LastSessions'))

# ---- 4. 큰 값 ----
foreach ($mb in 1, 16, 64) {
  $big = New-Object byte[] ($mb * 1MB)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r = Set-Raw "big$mb" 3 $big
  Out-Line "4.set_${mb}MiB" "rc=$r ms=$($sw.ElapsedMilliseconds)"
  if ($r -eq 0) { $n = 0; $t = 0; $r2 = [R]::RegQueryValueExW($k, "big$mb", [IntPtr]::Zero, [ref]$t, $null, [ref]$n); Out-Line "4.size_query_${mb}MiB" "rc=$r2 len=$n" }
}
foreach ($mb in 1, 16, 64) { (Get-Item "Registry::HKEY_CURRENT_USER\$base").GetValueNames() -contains "big$mb" | Out-Null }
foreach ($mb in 1, 16, 64) { try { Remove-ItemProperty -Path "Registry::HKEY_CURRENT_USER\$base" -Name "big$mb" -ErrorAction Stop } catch {} }

# ---- 5. 링크 키(REG_LINK) ----
$tgt = "$base\target"
$tk = [UIntPtr]::Zero
[R]::RegCreateKeyExW([R]::HKCU, $tgt, 0, $null, 0, [R]::KEY_ALL, [IntPtr]::Zero, [ref]$tk, [ref]$disp) | Out-Null
Set-Raw 'x' 1 ($u.GetBytes("target-value`0")) | Out-Null
[R]::RegSetValueExW($tk, 'x', 0, 1, $u.GetBytes("target-value`0"), 26) | Out-Null
[R]::RegCloseKey($tk) | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Test-Link($name, $target) {
  $lk = [UIntPtr]::Zero; $d = 0
  $r = [R]::RegCreateKeyExW([R]::HKCU, "$base\$name", 0, $null, ([R]::REG_OPTION_CREATE_LINK -bor [R]::REG_OPTION_VOLATILE), ([R]::KEY_ALL -bor [R]::KEY_CREATE_LINK), [IntPtr]::Zero, [ref]$lk, [ref]$d)
  Out-Line "5.create_link[$name]" "rc=$r"
  if ($r -ne 0) { return }
  $tb = $u.GetBytes($target)
  Out-Line "5.set_symlinkvalue[$name]" ([R]::RegSetValueExW($lk, 'SymbolicLinkValue', 0, 6, $tb, $tb.Length))
  [R]::RegCloseKey($lk) | Out-Null
  $ok = [UIntPtr]::Zero
  $r = [R]::RegOpenKeyExW([R]::HKCU, "$base\$name", 0, [R]::KEY_READ, [ref]$ok)
  Out-Line "5.open_through[$name]" "rc=$r"
  if ($r -eq 0) {
    $names = @(); try { $names = (Get-Item "Registry::HKEY_CURRENT_USER\$base\$name" -ErrorAction Stop).GetValueNames() | Select-Object -First 3 } catch {}
    Out-Line "5.values_through[$name]" ($names -join ',')
    [R]::RegCloseKey($ok) | Out-Null
  }
  # 지우기: 링크 자체를 열어(REG_OPTION_OPEN_LINK) NtDeleteKey
  $dk = [UIntPtr]::Zero
  $r = [R]::RegOpenKeyExW([R]::HKCU, "$base\$name", [R]::REG_OPTION_OPEN_LINK, [R]::DELETE, [ref]$dk)
  if ($r -eq 0) { Out-Line "5.delete_link[$name]" ("nt=0x{0:x}" -f [R]::NtDeleteKey($dk)); [R]::RegCloseKey($dk) | Out-Null } else { Out-Line "5.delete_link_open[$name]" "rc=$r" }
}
Test-Link 'link_same_hive' "\Registry\User\$sid\$tgt"
Test-Link 'link_to_hklm' '\Registry\Machine\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
Test-Link 'link_to_service_key' '\Registry\Machine\SYSTEM\CurrentControlSet\Services\EventLog\Parameters'

# ---- 6. 강제 종료 뒤에도 값이 남는가(Flush 없이) ----
$child = @"
`$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('$base', `$true)
`$k.SetValue('killed', [string[]]@('sumun-collector-1-00000001'), [Microsoft.Win32.RegistryValueKind]::MultiString)
[Environment]::FailFast('net3e-review: 쓰기 직후 강제 종료')
"@
$p = Start-Process powershell -ArgumentList '-NoProfile', '-Command', $child -PassThru -WindowStyle Hidden
$p.WaitForExit(15000) | Out-Null
$kv = (Get-Item "Registry::HKEY_CURRENT_USER\$base").GetValue('killed')
Out-Line '6.after_failfast' ("exit=0x{0:x} value=[{1}]" -f $p.ExitCode, ($kv -join ','))

# ---- 7. 값 하나 쓰기의 원자성 + 크기 질문과 읽기 사이 경쟁(ERROR_MORE_DATA) ----
$writer = @"
`$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('$base', `$true)
`$a = ,'sumun-collector-1-aaaaaaaa' * 40
`$b = ,'sumun-collector-2-bbbbbbbb' * 3
`$end = (Get-Date).AddSeconds(4)
while ((Get-Date) -lt `$end) { `$k.SetValue('race', [string[]]`$a, 'MultiString'); `$k.SetValue('race', [string[]]`$b, 'MultiString') }
"@
(Get-Item "Registry::HKEY_CURRENT_USER\$base").GetValue('x') | Out-Null
$rk = [UIntPtr]::Zero
[R]::RegOpenKeyExW([R]::HKCU, $base, 0, [R]::KEY_READ, [ref]$rk) | Out-Null
$wp = Start-Process powershell -ArgumentList '-NoProfile', '-Command', $writer -PassThru -WindowStyle Hidden
Start-Sleep -Milliseconds 800
$stat = @{ reads = 0; more_data = 0; mixed = 0; all_a = 0; all_b = 0; other_err = 0 }
$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.ElapsedMilliseconds -lt 2500) {
  $t = 0; $n = 0
  if ([R]::RegQueryValueExW($rk, 'race', [IntPtr]::Zero, [ref]$t, $null, [ref]$n) -ne 0) { $stat.other_err++; continue }
  $buf = New-Object byte[] $n
  $r = [R]::RegQueryValueExW($rk, 'race', [IntPtr]::Zero, [ref]$t, $buf, [ref]$n)
  $stat.reads++
  if ($r -eq 234) { $stat.more_data++; continue }
  if ($r -ne 0) { $stat.other_err++; continue }
  $s = $u.GetString($buf, 0, $n)
  $ha = $s.Contains('aaaaaaaa'); $hb = $s.Contains('bbbbbbbb')
  if ($ha -and $hb) { $stat.mixed++ } elseif ($ha) { $stat.all_a++ } elseif ($hb) { $stat.all_b++ }
}
$wp.WaitForExit(10000) | Out-Null
[R]::RegCloseKey($rk) | Out-Null
Out-Line '7.race' (($stat.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ')

# ---- 8. 키가 지워진 뒤 열린 핸들로 쓰기 ----
$dk2 = [UIntPtr]::Zero
[R]::RegCreateKeyExW([R]::HKCU, "$base\gone", 0, $null, 0, [R]::KEY_ALL, [IntPtr]::Zero, [ref]$dk2, [ref]$disp) | Out-Null
Out-Line '8.delete_key_while_open' ([R]::RegDeleteKeyW([R]::HKCU, "$base\gone"))
$bb = $u.GetBytes("a`0`0")
Out-Line '8.set_on_deleted_handle' ([R]::RegSetValueExW($dk2, 'v', 0, 7, $bb, $bb.Length))
Out-Line '8.flush_on_deleted_handle' ([R]::RegFlushKey($dk2))
[R]::RegCloseKey($dk2) | Out-Null

# ---- 9. 실행 파일 글자(ASCII) ----
foreach ($exe in 'D:\secretary\sumun\target\release\sumun-collector.exe', 'D:\secretary\sumun\target\debug\sumun-collector.exe') {
  if (-not (Test-Path $exe)) { Out-Line "9.missing" $exe; continue }
  $txt = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe))
  $kind = if ($exe -match 'release') { 'release' } else { 'debug' }
  Out-Line "9.time[$kind]" ((Get-Item $exe).LastWriteTime.ToString('s'))
  foreach ($w in 'RegOpenKeyExW', 'RegCreateKeyExW', 'RegSetValueExW', 'RegQueryValueExW', 'RegGetValueW', 'RegFlushKey', 'RegDeleteValueW', 'Parameters', 'CurrentControlSet', 'sumun-collector-dbg', 'StartServiceCtrlDispatcherW', 'ControlTraceW') {
    Out-Line "9.str[$kind][$w]" ([regex]::Matches($txt, [regex]::Escape($w)).Count)
  }
}

# ---- 정리 ----
[R]::RegCloseKey($k) | Out-Null
Out-Line 'z.delete_tree' ([R]::RegDeleteTreeW([R]::HKCU, $base))
Out-Line 'z.delete_base' ([R]::RegDeleteKeyW([R]::HKCU, $base))
Out-Line 'z.left' (Test-Path "Registry::HKEY_CURRENT_USER\$base")
Out-Line 'z.left_any_review_keys' (@(Get-ChildItem 'Registry::HKEY_CURRENT_USER\Software' | Where-Object { $_.PSChildName -like 'sumun-net3e-review-*' }).Count)
