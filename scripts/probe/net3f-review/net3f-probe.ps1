# [NET-3f 검토] 기록 키 권한 판정 실험(일반 권한).
# 바꾸는 것: HKCU\Software\sumun-net3f-review-<무작위> 아래만(끝에 지움).
# HKLM: 읽기(READ_CONTROL)와 "열기 시도"만. 쓰기 비트가 든 핸들이 열리면 아무것도 하지 않고 바로 닫는다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3f-review\net3f-probe.ps1
$ErrorActionPreference = 'Continue'
function Out-Line($k, $v) { Write-Output ("{0} = {1}" -f $k, $v) }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class F {
  public static readonly UIntPtr HKCU = new UIntPtr(0x80000001u);
  public static readonly UIntPtr HKLM = new UIntPtr(0x80000002u);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegCreateKeyExW(UIntPtr h, string sub, int res, string cls, int opt, int sam, IntPtr sa, out UIntPtr r, out int disp);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegOpenKeyExW(UIntPtr h, string sub, int opt, int sam, out UIntPtr r);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegSetValueExW(UIntPtr h, string name, int res, int type, byte[] data, int len);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegDeleteTreeW(UIntPtr h, string sub);
  [DllImport("advapi32.dll")] public static extern int RegCloseKey(UIntPtr h);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegDeleteKeyW(UIntPtr h, string sub);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern int RegRenameKey(UIntPtr h, string sub, string nw);
  [DllImport("advapi32.dll")] public static extern int RegGetKeySecurity(UIntPtr h, int si, byte[] sd, ref int len);
  [DllImport("advapi32.dll")] public static extern int RegSetKeySecurity(UIntPtr h, int si, IntPtr sd);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, int rev, out IntPtr sd, out int len);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(byte[] sd, int rev, int si, out IntPtr s, out int len);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
  [DllImport("ntdll.dll")] public static extern int NtQueryObject(UIntPtr h, int cls, byte[] buf, int len, out int ret);
  public const int OWNER=1, GROUP=2, DACL=4, SACL=8, LABEL=0x10;
  public const int KEY_READ = 0x20019, KEY_SET_VALUE = 0x2, KEY_CREATE_SUB_KEY = 0x4, KEY_CREATE_LINK = 0x20, KEY_QUERY_VALUE = 0x1, READ_CONTROL = 0x20000, WRITE_DAC = 0x40000, WRITE_OWNER = 0x80000, DELETE = 0x10000, MAXIMUM_ALLOWED = 0x02000000;
  public const int WRITE_BITS = 0x2 | 0x4 | 0x20 | 0x10000 | 0x40000 | 0x80000;
  public static int LastErr() { return Marshal.GetLastWin32Error(); }
  // 키 핸들의 보안 설명자 → SDDL
  public static string Sddl(UIntPtr k, int si) {
    int n = 0; int r = RegGetKeySecurity(k, si, null, ref n);
    if (r != 122 && r != 0) return "ERR get " + r;
    var b = new byte[n]; r = RegGetKeySecurity(k, si, b, ref n);
    if (r != 0) return "ERR get " + r;
    return ToSddl(b, si);
  }
  public static string ToSddl(byte[] b, int si) {
    IntPtr s; int l;
    if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(b, 1, si, out s, out l)) return "ERR conv " + LastErr();
    string t = Marshal.PtrToStringUni(s); LocalFree(s); return t;
  }
  // SDDL 글자 → 바이너리 → 정규 SDDL(왕복)
  public static string RoundTrip(string sddl) {
    IntPtr sd; int len;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out len)) return "ERR parse " + LastErr();
    var b = new byte[len]; Marshal.Copy(sd, b, 0, len); LocalFree(sd);
    return ToSddl(b, OWNER | GROUP | DACL | LABEL);
  }
  public static int SetSd(UIntPtr k, string sddl, int si) {
    IntPtr sd; int len;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out len)) return -LastErr();
    int r = RegSetKeySecurity(k, si, sd); LocalFree(sd); return r;
  }
  // 핸들이 받은 권한(ObjectBasicInformation.GrantedAccess, 오프셋 4)
  public static string Granted(UIntPtr h) {
    var b = new byte[56]; int ret; int r = NtQueryObject(h, 0, b, b.Length, out ret);
    if (r != 0) return "nt=" + r.ToString("x");
    return "0x" + BitConverter.ToInt32(b, 4).ToString("x");
  }
  // HKLM 열기 시도: 열리면 받은 권한만 읽고 바로 닫음
  public static string TryOpen(UIntPtr root, string path, int sam) {
    UIntPtr k; int r = RegOpenKeyExW(root, path, 0, sam, out k);
    if (r != 0) return "rc=" + r;
    string g = Granted(k); RegCloseKey(k);
    return "rc=0 granted=" + g;
  }
}
'@

$rand = -join ((48..57) + (97..102) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$base = "Software\sumun-net3f-review-$rand"
Out-Line '0.base' "HKCU\$base"
Out-Line '0.integrity' ((whoami /groups /fo csv | ConvertFrom-Csv | Where-Object { $_.'Group Name' -match 'Mandatory Label' }).'Group Name')
$me = ([System.Security.Principal.WindowsIdentity]::GetCurrent()).User.Value
$machine = $me -replace '-\d+$', ''
Out-Line '0.me_rid' ($me -replace '^.*-', '')

# ---- 1. 실제 키(HKLM) SDDL 읽기: READ_CONTROL로만 연다 ----
$svc = 'SYSTEM\CurrentControlSet\Services'
foreach ($p in @($svc, "$svc\sumun-collector", "$svc\EventLog", "$svc\EventLog\Security", "$svc\Dnscache", "$svc\Dnscache\Parameters", "$svc\Dnscache\Security")) {
  $k = [UIntPtr]::Zero
  $r = [F]::RegOpenKeyExW([F]::HKLM, $p, 0, [F]::READ_CONTROL, [ref]$k)
  if ($r -ne 0) { Out-Line "1.sddl[$p]" "open rc=$r"; continue }
  Out-Line "1.sddl[$p]" ([F]::Sddl($k, [F]::OWNER -bor [F]::GROUP -bor [F]::DACL -bor [F]::LABEL))
  [void][F]::RegCloseKey($k)
}
# 모든 서비스 키·Security 하위 키·Parameters: 읽힘·주인·DACL 모양 세기
$stat = @{ keys = 0; key_rc_fail = 0; sec_exist = 0; sec_rc_fail = 0; par_exist = 0; par_rc_fail = 0 }
$owners = @{}; $secOwners = @{}; $parOwners = @{}; $secShapes = @{}; $keyShapes = @{}
$hk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($svc)
foreach ($n in $hk.GetSubKeyNames()) {
  $stat.keys++
  $k = [UIntPtr]::Zero
  if ([F]::RegOpenKeyExW([F]::HKLM, "$svc\$n", 0, [F]::READ_CONTROL, [ref]$k) -ne 0) { $stat.key_rc_fail++; continue }
  $s = [F]::Sddl($k, [F]::OWNER -bor [F]::DACL); [void][F]::RegCloseKey($k)
  $o = ($s -replace '^O:([^:]+?)D:.*$', '$1'); $owners[$o] = 1 + [int]$owners[$o]
  $d = ($s -replace '^O:[^:]+?D:', ''); $keyShapes[$d] = 1 + [int]$keyShapes[$d]
  $sub = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey("$svc\$n")
  if ($null -eq $sub) { continue }
  $subs = $sub.GetSubKeyNames(); $sub.Close()
  foreach ($pair in @(@('Security', $secOwners, 'sec'), @('Parameters', $parOwners, 'par'))) {
    if ($subs -notcontains $pair[0]) { continue }
    $stat["$($pair[2])_exist"]++
    $k2 = [UIntPtr]::Zero
    $r2 = [F]::RegOpenKeyExW([F]::HKLM, "$svc\$n\$($pair[0])", 0, [F]::READ_CONTROL, [ref]$k2)
    if ($r2 -ne 0) { $stat["$($pair[2])_rc_fail"]++; continue }
    $s2 = [F]::Sddl($k2, [F]::OWNER -bor [F]::DACL); [void][F]::RegCloseKey($k2)
    $o2 = ($s2 -replace '^O:([^:]+?)D:.*$', '$1'); $pair[1][$o2] = 1 + [int]$pair[1][$o2]
    if ($pair[2] -eq 'sec') { $d2 = ($s2 -replace '^O:[^:]+?D:', ''); $secShapes[$d2] = 1 + [int]$secShapes[$d2] }
  }
}
$hk.Close()
Out-Line '1.scan' (($stat.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ')
Out-Line '1.key_owners' (($owners.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 5 | ForEach-Object { "$($_.Name)x$($_.Value)" }) -join ' ')
Out-Line '1.sec_owners' (($secOwners.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 5 | ForEach-Object { "$($_.Name)x$($_.Value)" }) -join ' ')
Out-Line '1.par_owners' (($parOwners.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 6 | ForEach-Object { "$(($_.Name) -replace '(S-1-5-80-\d+)-.*','$1-…')x$($_.Value)" }) -join ' ')
$top = $keyShapes.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 2
foreach ($t in $top) { Out-Line '1.key_dacl_top' ("x$($t.Value) " + ($t.Name -replace 'S-1-15-3-1024-[\d-]+', 'S-1-15-3-1024-…')) }
$top = $secShapes.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 3
foreach ($t in $top) { Out-Line '1.sec_dacl_top' ("x$($t.Value) " + $t.Name) }

# ---- 2. 일반 사용자의 실효 권한(열기 시도). 쓰기 비트가 든 핸들은 바로 닫음 ----
foreach ($p in @($svc, "$svc\EventLog", "$svc\EventLog\Parameters", "$svc\EventLog\Security", "$svc\Dnscache\Parameters")) {
  Out-Line "2.max[$p]" ([F]::TryOpen([F]::HKLM, $p, [F]::MAXIMUM_ALLOWED))
  Out-Line "2.set[$p]" ([F]::TryOpen([F]::HKLM, $p, [F]::KEY_SET_VALUE))
  Out-Line "2.rc[$p]" ([F]::TryOpen([F]::HKLM, $p, [F]::READ_CONTROL))
}

# ---- 3. 같은 보안 설명자의 다른 표현(왕복 — OS가 정규형으로 바꾸는가) ----
$svcsid = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
$variants = [ordered]@{
  'alias_LS'      = 'O:BAD:P(A;;KA;;;LS)'
  'full_S-1-5-19' = 'O:BAD:P(A;;KA;;;S-1-5-19)'
  'lower_sid'     = 'O:BAD:P(A;;KA;;;s-1-5-19)'
  'hex_subauth'   = 'O:BAD:P(A;;KA;;;S-1-5-0x13)'
  'zero_pad'      = 'O:BAD:P(A;;KA;;;S-1-5-019)'
  'lower_alias'   = 'O:ba D:P(A;;KA;;;ls)'
  'hex_KA'        = 'O:BAD:P(A;;0xF003F;;;LS)'
  'hex_lower_0X'  = 'O:BAD:P(A;;0X2;;;LS)'
  'GA'            = 'O:BAD:P(A;;GA;;;LS)'
  'GW'            = 'O:BAD:P(A;;GW;;;LS)'
  'KW'            = 'O:BAD:P(A;;KW;;;LS)'
  'DC_=0x2'       = 'O:BAD:P(A;;DC;;;LS)'
  'LC_=0x4'       = 'O:BAD:P(A;;LC;;;LS)'
  'WP_=0x20'      = 'O:BAD:P(A;;WP;;;LS)'
  'FW'            = 'O:BAD:P(A;;FW;;;LS)'
  'FA'            = 'O:BAD:P(A;;FA;;;LS)'
  'WD_right'      = 'O:BAD:P(A;;WD;;;BU)'
  'SD_WO'         = 'O:BAD:P(A;;SDWO;;;BU)'
  'svc_0x20003'   = "O:BAD:P(A;;KA;;;SY)(A;;0x20003;;;$svcsid)(A;;KR;;;BU)"
  'svc_0x20006'   = "O:BAD:P(A;;0x20006;;;$svcsid)"
  'all_services'  = 'O:BAD:P(A;;KW;;;S-1-5-80-0)'
  'SERVICE_SU'    = 'O:BAD:P(A;;KW;;;SU)'
  'OW_full'       = 'O:LSD:P(A;;KA;;;OW)'
  'CO_effective'  = 'O:BAD:P(A;;KA;;;CO)'
  'IO_CO'         = 'O:BAD:P(A;CIIO;KA;;;CO)(A;;KR;;;BU)'
  'local_admin'   = "O:BAD:P(A;;KA;;;$machine-500)"
  'machine_user'  = "O:BAD:P(A;;KA;;;$machine-1001)"
  'trusted_inst'  = 'O:S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464D:P(A;;KA;;;S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464)'
  'null_dacl'     = 'O:BAD:NO_ACCESS_CONTROL'
  'no_D'          = 'O:BA'
  'empty_dacl'    = 'O:BAD:P'
  'deny_after'    = 'O:BAD:P(A;;KA;;;LS)(D;;KW;;;LS)'
  'deny_before'   = 'O:BAD:P(D;;KW;;;LS)(A;;KA;;;LS)'
  'cond_XA'       = 'O:BAD:P(XA;;KA;;;WD;(Exists WIN://SYSAPPID))'
  'object_OA'     = 'O:BAD:P(OA;;KA;;;LS)'
  'object_OA_g'   = 'O:BAD:P(OA;;KA;00000000-0000-0000-0000-000000000001;;LS)'
  'label'         = 'O:BAD:P(A;;KR;;;BU)S:(ML;;NW;;;HI)'
  'dup_ace'       = "O:BAD:P(A;;KR;;;$svcsid)(A;;LC;;;$svcsid)"
  'AI_flags'      = 'O:BAD:PAI(A;ID;KA;;;LS)'
  'group_only'    = 'O:BAG:LSD:P(A;;KR;;;BU)'
  'AC_appcontainer' = 'O:BAD:P(A;;KW;;;AC)'
  'IU'            = 'O:BAD:P(A;;KW;;;IU)'
  'restricted_RC' = 'O:BAD:P(A;;KW;;;RC)'
  'WR_writerestr' = 'O:BAD:P(A;;KW;;;WR)'
}
foreach ($v in $variants.GetEnumerator()) { Out-Line "3.rt[$($v.Name)]" ([F]::RoundTrip($v.Value)) }

# ---- 4. HKCU 시험 키: 실제로 붙여 보고(정규화·generic 매핑) 내 토큰으로 열어 보기 ----
$k = [UIntPtr]::Zero; $disp = 0
$r = [F]::RegCreateKeyExW([F]::HKCU, $base, 0, $null, 0, 0xF003F, [IntPtr]::Zero, [ref]$k, [ref]$disp)
Out-Line '4.create_base' $r
[void][F]::RegCloseKey($k)
$cases = [ordered]@{
  'GA_me'           = "D:P(A;;GA;;;$me)"
  'GW_me_plus_KR'   = "D:P(A;;GW;;;$me)(A;;KR;;;$me)"
  'DC_me'           = "D:P(A;;DCRC;;;$me)"
  'FW_me'           = "D:P(A;;FW;;;$me)"
  'allow_then_deny' = "D:P(A;;KA;;;$me)(D;;KW;;;$me)"
  'deny_then_allow' = "D:P(D;;KW;;;$me)(A;;KA;;;$me)"
  'cond_true'       = "D:P(XA;;KA;;;$me;(Member_of {SID(WD)}))"
  'cond_false'      = "D:P(XA;;KA;;;$me;(Member_of {SID(SY)}))(A;;KR;;;$me)"
  'object_noguid'   = "D:P(OA;;KA;;;$me)"
  'object_guid'     = "D:P(OA;;KA;00000000-0000-0000-0000-000000000001;;$me)"
  'IO_only'         = "D:P(A;CIIO;KA;;;$me)(A;;KR;;;$me)"
  'empty_owner_me'  = 'D:P'
  'empty_OW_RC'     = "D:P(A;;RC;;;OW)(A;;SD;;;$me)"   # 1회차는 (A;;RC;;;OW)만 둬서 지우지 못하는 키가 남았다 — 지우기(SD)만 따로 준다
  'OW_full'         = 'D:P(A;;KA;;;OW)'
  'null_dacl'       = 'D:NO_ACCESS_CONTROL'
  'all_services'    = "D:P(A;;KR;;;$me)(A;;KW;;;S-1-5-80-0)"
}
$i = 0
foreach ($c in $cases.GetEnumerator()) {
  $i++
  $sub = "$base\c$i"
  $k = [UIntPtr]::Zero
  [void][F]::RegCreateKeyExW([F]::HKCU, $sub, 0, $null, 0, 0xF003F, [IntPtr]::Zero, [ref]$k, [ref]$disp)
  $rs = [F]::SetSd($k, $c.Value, [F]::DACL -bor 0x80000000)   # PROTECTED_DACL
  $back = [F]::Sddl($k, [F]::DACL)
  [void][F]::RegCloseKey($k)
  $set = [F]::TryOpen([F]::HKCU, $sub, [F]::KEY_SET_VALUE)
  $cs  = [F]::TryOpen([F]::HKCU, $sub, [F]::KEY_CREATE_SUB_KEY)
  $wd  = [F]::TryOpen([F]::HKCU, $sub, [F]::WRITE_DAC)
  $mx  = [F]::TryOpen([F]::HKCU, $sub, [F]::MAXIMUM_ALLOWED)
  Out-Line "4.case[$($c.Name)]" ("set_sd=$rs stored=" + ($back -replace [regex]::Escape($me), 'ME') + " | SET_VALUE $set | CREATE_SUB $cs | WRITE_DAC $wd | MAX $mx")
  # 정리 준비: 주인(나)이므로 DACL을 되돌린다
  $k = [UIntPtr]::Zero
  if ([F]::RegOpenKeyExW([F]::HKCU, $sub, 0, [F]::WRITE_DAC, [ref]$k) -eq 0) { [void][F]::SetSd($k, "D:P(A;;KA;;;$me)", [F]::DACL -bor 0x80000000); [void][F]::RegCloseKey($k) } else { Out-Line "4.restore[$($c.Name)]" ('WRITE_DAC fail, delete_key=' + [F]::RegDeleteKeyW([F]::HKCU, $sub)) }
}
# CREATOR OWNER 상속: 부모에 (A;CIIO;KA;;;CO)를 두고 하위 키를 만들면
$k = [UIntPtr]::Zero
[void][F]::RegCreateKeyExW([F]::HKCU, "$base\co", 0, $null, 0, 0xF003F, [IntPtr]::Zero, [ref]$k, [ref]$disp)
Out-Line '4.co_parent_set' ([F]::SetSd($k, "D:P(A;CIIO;KA;;;CO)(A;;KA;;;$me)", [F]::DACL -bor 0x80000000))
[void][F]::RegCloseKey($k)
$k = [UIntPtr]::Zero
[void][F]::RegCreateKeyExW([F]::HKCU, "$base\co\child", 0, $null, 0, 0xF003F, [IntPtr]::Zero, [ref]$k, [ref]$disp)
Out-Line '4.co_child' (([F]::Sddl($k, [F]::OWNER -bor [F]::DACL)) -replace [regex]::Escape($me), 'ME')
[void][F]::RegCloseKey($k)

# 판정(핸들 A)과 사용(경로로 다시 열기) 사이에 키가 바뀌는 경우: 이름 바꾸기 + 같은 이름 새 키
$k = [UIntPtr]::Zero
[void][F]::RegCreateKeyExW([F]::HKCU, "$base\t\Parameters", 0, $null, 0, 0xF003F, [IntPtr]::Zero, [ref]$k, [ref]$disp)
[void][F]::SetSd($k, "D:P(A;;KA;;;$me)", [F]::DACL); [void][F]::RegCloseKey($k)
$h1 = [UIntPtr]::Zero
Out-Line '4.toctou_open_h1' ([F]::RegOpenKeyExW([F]::HKCU, "$base\t\Parameters", 0, ([F]::READ_CONTROL -bor [F]::KEY_SET_VALUE), [ref]$h1))
$tk = [UIntPtr]::Zero
[void][F]::RegOpenKeyExW([F]::HKCU, "$base\t", 0, 0xF003F, [ref]$tk)
Out-Line '4.toctou_rename' ([F]::RegRenameKey($tk, 'Parameters', 'old'))
[void][F]::RegCloseKey($tk)
$k = [UIntPtr]::Zero
[void][F]::RegCreateKeyExW([F]::HKCU, "$base\t\Parameters", 0, $null, 0, 0xF003F, [IntPtr]::Zero, [ref]$k, [ref]$disp)
[void][F]::SetSd($k, "D:P(A;;KA;;;$me)(A;;KA;;;WD)", [F]::DACL); [void][F]::RegCloseKey($k)
Out-Line '4.toctou_sddl_via_h1' (([F]::Sddl($h1, [F]::DACL)) -replace [regex]::Escape($me), 'ME')
$k = [UIntPtr]::Zero; [void][F]::RegOpenKeyExW([F]::HKCU, "$base\t\Parameters", 0, [F]::READ_CONTROL, [ref]$k)
Out-Line '4.toctou_sddl_via_path' (([F]::Sddl($k, [F]::DACL)) -replace [regex]::Escape($me), 'ME'); [void][F]::RegCloseKey($k)
$bytes = [Text.Encoding]::Unicode.GetBytes("x`0`0")
Out-Line '4.toctou_write_via_h1' ([F]::RegSetValueExW($h1, 'LastSessions', 0, 7, $bytes, $bytes.Length))
[void][F]::RegCloseKey($h1)
Out-Line '4.toctou_value_in_old' ((Get-ItemProperty -LiteralPath "HKCU:\$base\t\old" -ErrorAction SilentlyContinue).LastSessions -join '|')
Out-Line '4.toctou_value_in_new' ((Get-ItemProperty -LiteralPath "HKCU:\$base\t\Parameters" -ErrorAction SilentlyContinue).LastSessions -join '|')

# ---- 6. 서비스 개체 보안 설명자(SCM, 읽기만): sc sdshow — 서비스 SID·SU·IU에 CHANGE_CONFIG(DC)·WD·WO가 있는 서비스 세기 ----
$names = (Get-Service -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$c6 = @{ total = 0; read_fail = 0; dc_to_nonadmin = 0 }; $ex6 = @()
foreach ($n in $names) {
  $c6.total++
  $s = (& "$env:SystemRoot\System32\sc.exe" sdshow $n 2>$null | Where-Object { $_ -match '^D:' }) -join ''
  if (-not $s) { $c6.read_fail++; continue }
  foreach ($m in [regex]::Matches($s, '\(A;[^;]*;([^;]*);;;([^)]*)\)')) {
    $r = $m.Groups[1].Value; $who = $m.Groups[2].Value
    if ($who -in @('SY', 'BA')) { continue }
    if ($r -match '^(?:[A-Z]{2})*?(DC|WD|WO|GA|GW)' -or $r -match '^0x') { $c6.dc_to_nonadmin++; if ($ex6.Count -lt 3) { $ex6 += "$n $who $r" }; break }
  }
}
Out-Line '6.scm_sd' (($c6.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ')
foreach ($e in $ex6) { Out-Line '6.example' ($e -replace '(S-1-5-80-\d+)-[\d-]+', '$1-…') }
Out-Line '6.sdshow_Dnscache' ((& "$env:SystemRoot\System32\sc.exe" sdshow Dnscache) -join '')

# ---- 5. 정리 ----
Out-Line '5.delete_tree' ([F]::RegDeleteTreeW([F]::HKCU, $base))
$k = [UIntPtr]::Zero
$rr = [F]::RegOpenKeyExW([F]::HKCU, $base, 0, [F]::KEY_READ, [ref]$k)
if ($rr -eq 0) { [void][F]::RegCloseKey($k) }
Out-Line '5.base_open_after' $rr
Out-Line '5.left_review_keys' ((Get-ChildItem 'HKCU:\Software' | Where-Object { $_.PSChildName -like 'sumun-net3f-review-*' } | ForEach-Object { $_.PSChildName }) -join ',')
