# [NET-5b 검토] 서비스 개체 보안 설명자(SCM) 읽기 전용 실험 — 일반 권한.
# 바꾸는 것 없음: 서비스 만들기·바꾸기·지우기·시작·멈춤 없음, 레지스트리 쓰기 없음, 바깥 연결 없음.
# OpenService로 연 핸들은 받은 권한만 세고 바로 닫는다(어떤 SCM 호출에도 쓰지 않음).
# 출력에 이 PC 사용자 SID는 ME, 그 밖 긴 SID는 앞부분만 남긴다.
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class P {
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr OpenSCManagerW(string m, string d, uint a);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr OpenServiceW(IntPtr scm, string n, uint a);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool CloseServiceHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool QueryServiceObjectSecurity(IntPtr h, uint info, byte[] sd, uint len, out uint need);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(byte[] sd, uint rev, uint info, out IntPtr s, out uint len);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint rev, out IntPtr sd, out uint len);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint info, out IntPtr s, out uint len);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetSecurityDescriptorDacl(byte[] sd, out bool present, out IntPtr dacl, out bool def);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetSecurityDescriptorControl(byte[] sd, out ushort c, out uint rev);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetAce(IntPtr acl, uint i, out IntPtr ace);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr s);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool DuplicateToken(IntPtr t, int lvl, out IntPtr d);
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct GM { public uint R, W, X, A; }
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool AccessCheck(IntPtr sd, IntPtr tok, uint desired, ref GM map, byte[] ps, ref uint psl, out uint granted, out bool status);
  [DllImport("advapi32.dll")] public static extern void MapGenericMask(ref uint m, ref GM map);

  public static int LastErr() { return Marshal.GetLastWin32Error(); }
  public static string Str(IntPtr p) { string s = Marshal.PtrToStringUni(p); LocalFree(p); return s; }

  // 서비스 이름 하나: 결과 [오류 또는 SDDL]
  public static string QuerySd(IntPtr scm, string name, uint info, out byte[] sdOut) {
    sdOut = null;
    IntPtr h = OpenServiceW(scm, name, 0x20000);
    if (h == IntPtr.Zero) return "open=" + LastErr();
    try {
      uint need; QueryServiceObjectSecurity(h, info, new byte[0], 0, out need);
      int e = LastErr();
      if (need == 0) return "q0=" + e;
      byte[] b = new byte[need];
      if (!QueryServiceObjectSecurity(h, info, b, need, out need)) return "q=" + LastErr();
      sdOut = b;
      IntPtr s; uint l;
      if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(b, 1, info, out s, out l)) return "conv=" + LastErr();
      return Str(s);
    } finally { CloseServiceHandle(h); }
  }
  // 이진 DACL을 돌며 ACE 종류·플래그·마스크·SID
  public static List<string> Aces(byte[] sd) {
    var o = new List<string>();
    bool pr, df; IntPtr dacl;
    if (!GetSecurityDescriptorDacl(sd, out pr, out dacl, out df)) { o.Add("getdacl=" + LastErr()); return o; }
    if (!pr) { o.Add("NO_DACL"); return o; }
    if (dacl == IntPtr.Zero) { o.Add("NULL_DACL"); return o; }
    int count = Marshal.ReadInt16(dacl, 4);
    for (uint i = 0; i < count; i++) {
      IntPtr a; if (!GetAce(dacl, i, out a)) { o.Add("getace=" + LastErr()); continue; }
      byte type = Marshal.ReadByte(a, 0), flags = Marshal.ReadByte(a, 1);
      uint mask = (uint)Marshal.ReadInt32(a, 4);
      string sid = "?";
      if (type == 0 || type == 1) { IntPtr ss; if (ConvertSidToStringSidW(IntPtr.Add(a, 8), out ss)) sid = Str(ss); }
      o.Add(type + "|" + flags + "|" + mask.ToString("X") + "|" + sid);
    }
    return o;
  }
  public static uint TryOpen(IntPtr scm, string name, uint access, out int err) {
    IntPtr h = OpenServiceW(scm, name, access);
    if (h == IntPtr.Zero) { err = LastErr(); return 0; }
    err = 0; CloseServiceHandle(h); return 1;
  }
  static IntPtr imp = IntPtr.Zero;
  public static string Check(string sddl, uint desired, GM map) {
    if (imp == IntPtr.Zero) {
      IntPtr t; if (!OpenProcessToken(GetCurrentProcess(), 0x0002 | 0x0008, out t)) return "tok=" + LastErr();
      if (!DuplicateToken(t, 1, out imp)) return "dup=" + LastErr();
      CloseHandle(t);
    }
    IntPtr sd; uint l;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out l)) return "parse=" + LastErr();
    try {
      MapGenericMask(ref desired, ref map);
      byte[] ps = new byte[256]; uint psl = 256; uint g; bool st;
      if (!AccessCheck(sd, imp, desired, ref map, ps, ref psl, out g, out st)) return "ac=" + LastErr();
      return st ? ("0x" + g.ToString("X")) : ("denied0x" + g.ToString("X"));
    } finally { LocalFree(sd); }
  }
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool CreatePrivateObjectSecurity(IntPtr parent, IntPtr creator, out IntPtr nsd, bool container, IntPtr token, ref GM map);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool DestroyPrivateObjectSecurity(ref IntPtr sd);
  // 만든이 SD를 주어진 매핑으로 "개체에 붙인" 꼴(일반 권한이 개체 권한으로 바뀌는지)
  public static string Mapped(string sddl, GM map) {
    IntPtr c; uint l;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out c, out l)) return "parse=" + LastErr();
    IntPtr t; if (!OpenProcessToken(GetCurrentProcess(), 0x0008, out t)) { LocalFree(c); return "tok=" + LastErr(); }
    try {
      IntPtr n;
      if (!CreatePrivateObjectSecurity(IntPtr.Zero, c, out n, false, t, ref map)) return "cpos=" + LastErr();
      IntPtr s; uint k;
      bool ok = ConvertSecurityDescriptorToStringSecurityDescriptorW(n, 1, 0x4, out s, out k);
      string r = ok ? Str(s) : "conv=" + LastErr();
      DestroyPrivateObjectSecurity(ref n);
      return r;
    } finally { LocalFree(c); CloseHandle(t); }
  }
  public static string RoundTrip(string sddl) {
    IntPtr sd; uint l;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out l)) return "parse=" + LastErr();
    try {
      IntPtr s; uint n;
      if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, 0x7, out s, out n)) return "conv=" + LastErr();
      return Str(s);
    } finally { LocalFree(sd); }
  }
}
'@
Add-Type -TypeDefinition $src
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Hide([string]$s) {
  if ($null -eq $s) { return $s }
  $s = $s.Replace($me, 'ME')
  return [regex]::Replace($s, 'S-1-5-(21|80)-(\d+)(-\d+)+', { param($m) "S-1-5-$($m.Groups[1].Value)-$($m.Groups[2].Value.Substring(0,[Math]::Min(4,$m.Groups[2].Value.Length)))…" })
}
$svcSid = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
$plan = "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;$svcSid)"
$SVC_MAP = New-Object P+GM; $SVC_MAP.R = 0x2008D; $SVC_MAP.W = 0x20002; $SVC_MAP.X = 0x20170; $SVC_MAP.A = 0xF01FF
$KEY_MAP = New-Object P+GM; $KEY_MAP.R = 0x20019; $KEY_MAP.W = 0x20006; $KEY_MAP.X = 0x20019; $KEY_MAP.A = 0xF003F

"0.integrity = " + (& "$env:SystemRoot\System32\whoami.exe" /groups | Select-String 'Mandatory Label' | ForEach-Object { ($_ -split '\s{2,}')[0] })

# ① 모든 서비스의 SD(주인·그룹·DACL), 이진 ACE 세기
$scm = [P]::OpenSCManagerW([NullString]::Value, [NullString]::Value, 0x1)
"1.scm_connect = " + $(if ($scm -eq [IntPtr]::Zero) { "fail " + [P]::LastErr() } else { "ok" })
$names = (Get-Service | ForEach-Object { $_.Name })
$owners = @{}; $groups = @{}; $ctl = @{}; $types = @{}; $flagsSeen = @{}; $fail = @{}; $daclShapes = @{}
$f21 = 0; $i8 = 0; $generic = 0; $total = 0; $examples = @(); $nonSyBaOwners = @()
$labelRes = @{}; $saclRes = @{}; $condEx = @(); $protEx = @()
foreach ($n in $names) {
  $total++
  $sd = $null
  $s = [P]::QuerySd($scm, $n, 0x7, [ref]$sd)
  if ($null -eq $sd) { $fail[$s] = 1 + [int]$fail[$s]; continue }
  $o = if ($s -match '^O:([^:]+?)G:') { $Matches[1] } else { '(없음)' }
  $g = if ($s -match 'G:([^:]+?)D:') { $Matches[1] } else { '(없음)' }
  $owners[(Hide $o)] = 1 + [int]$owners[(Hide $o)]
  $groups[(Hide $g)] = 1 + [int]$groups[(Hide $g)]
  if ($o -ne 'SY') { $nonSyBaOwners += "$n=$(Hide $o)" }
  if ($s -match 'XA;|ZA;') { $condEx += "$n " + (Hide (($s -split 'D:',2)[1])) }
  if ($s -match 'D:P') { $protEx += "$n" }
  $d0 = ($s -replace '^.*?D:', 'D:') -replace 'S:.*$', ''
  $c = 0; $r = 0; [void][P]::GetSecurityDescriptorControl($sd, [ref]$c, [ref]$r)
  $ck = ('0x{0:X}' -f ($c -band 0x1C00))  # DACL_AUTO_INHERIT_REQ/AUTO_INHERITED/PROTECTED
  $ctl[$ck] = 1 + [int]$ctl[$ck]
  $d = ($s -replace '^.*?D:', 'D:') -replace 'S:.*$', ''
  $dk = Hide $d; $daclShapes[$dk] = 1 + [int]$daclShapes[$dk]
  $hitF21 = $false; $hitI8 = $false
  foreach ($a in [P]::Aces($sd)) {
    $p = $a -split '\|'
    if ($p.Count -lt 4) { $types[$a] = 1 + [int]$types[$a]; continue }
    $types[$p[0]] = 1 + [int]$types[$p[0]]
    $flagsSeen[$p[1]] = 1 + [int]$flagsSeen[$p[1]]
    $m = [Convert]::ToUInt32($p[2], 16)
    if ($m -band 0xF0000000) { $generic++ }
    $mm = $m; [P]::MapGenericMask([ref]$mm, [ref]$SVC_MAP)
    $sid = $p[3]
    if ($p[0] -eq '0' -and $sid -ne 'S-1-5-18' -and $sid -ne 'S-1-5-32-544') {
      if ($mm -band (0x2 -bor 0x10000 -bor 0x40000 -bor 0x80000)) { $hitF21 = $true; if ($examples.Count -lt 8) { $examples += "$n $(Hide $sid) 0x$('{0:X}' -f $mm)" } }
      if ($mm -band (0x2 -bor 0x10 -bor 0x20 -bor 0x40 -bor 0x100 -bor 0x10000 -bor 0x40000 -bor 0x80000)) { $hitI8 = $true }
    }
  }
  if ($hitF21) { $f21++ }; if ($hitI8) { $i8++ }
}
foreach ($n in ($names | Select-Object -First 400)) {
  $sd = $null
  $s = [P]::QuerySd($scm, $n, 0x10, [ref]$sd)  # LABEL_SECURITY_INFORMATION
  $k = if ($null -eq $sd) { $s } else { $s }
  $labelRes[$k] = 1 + [int]$labelRes[$k]
}
foreach ($n in ($names | Select-Object -First 30)) {
  $sd = $null
  $s = [P]::QuerySd($scm, $n, 0x8, [ref]$sd)   # SACL — 특권 없음, 실패가 정상
  $saclRes[$s] = 1 + [int]$saclRes[$s]
}
"1.total = $total  read_fail = " + (($fail.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"1.owners = " + (($owners.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"1.groups = " + (($groups.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"1.owner_not_SY = " + ($nonSyBaOwners -join ' ')
"1.conditional_ace = " + ($condEx -join ' || ')
"1.protected = " + ($protEx -join ' ')
"1.control(0x1C00 부분) = " + (($ctl.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"1.ace_types = " + (($types.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"1.ace_flags = " + (($flagsSeen.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"1.generic_bits_in_stored = $generic"
"1.f21_hit(SY·BA 밖에 DC·SD·WD·WO, 일반 권한은 서비스 매핑 뒤) = $f21   1.i8_hit(+RP·WP·DT·CR) = $i8"
foreach ($e in $examples) { "1.example = $e" }
$daclShapes.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 4 | ForEach-Object { "1.dacl_top = x$($_.Value) $($_.Key)" }
"1.label_query = " + (($labelRes.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 4 | ForEach-Object { "x$($_.Value) $($_.Key)" }) -join ' || ')
"1.sacl_query = " + (($saclRes.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')

# ② OpenService 권한 비트마다 열기 시도(열리면 바로 닫음) + AccessCheck(서비스 매핑) 예측과 맞춰 보기
$bits = [ordered]@{ CC=0x1; DC=0x2; LC=0x4; SW=0x8; RP=0x10; WP=0x20; DT=0x40; LO=0x80; CR=0x100; SD=0x10000; RC=0x20000; WD=0x40000; WO=0x80000; ASS=0x1000000; MAX=0x2000000; GR=[Convert]::ToUInt32("80000000",16); GW=[uint32]0x40000000; GX=[uint32]0x20000000; GA=[uint32]0x10000000; x200=0x200 }
$openStats = @{}; $agree = 0; $disagree = 0; $disEx = @(); $openable = @{}
foreach ($n in $names) {
  $sd = $null
  $s = [P]::QuerySd($scm, $n, 0x7, [ref]$sd)
  foreach ($kv in $bits.GetEnumerator()) {
    $err = 0
    $ok = [P]::TryOpen($scm, $n, [uint32]$kv.Value, [ref]$err)
    $key = "$($kv.Key)=" + $(if ($ok) { 'ok' } else { $err })
    $openStats[$key] = 1 + [int]$openStats[$key]
    if ($ok -and @('DC','SD','WD','WO','GW','GA','RP','WP','DT','CR') -contains $kv.Key) { $openable["$($kv.Key)"] = 1 + [int]$openable["$($kv.Key)"] }
    if ($null -ne $sd -and @('ASS','MAX','x200') -notcontains $kv.Key) {
      $pred = [P]::Check($s, [uint32]$kv.Value, $SVC_MAP)
      $predOk = $pred -like '0x*'
      if ($predOk -eq [bool]$ok) { $agree++ } else { $disagree++; if ($disEx.Count -lt 6) { $disEx += "$n $($kv.Key) open=$ok ac=$pred" } }
    }
  }
}
"2.open_by_bit = " + (($openStats.GetEnumerator() | Sort-Object Key | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"2.me_openable_dangerous = " + (($openable.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')
"2.accesscheck_vs_open = agree $agree disagree $disagree"
foreach ($e in $disEx) { "2.disagree = $e" }
foreach ($nm in @('sumun-collector', 'SUMUN-COLLECTOR', 'sumun-collector ', 'a\b', '')) {
  $err = 0; $ok = [P]::TryOpen($scm, $nm, 0x20000, [ref]$err)
  "2.open_name['$nm'] RC = " + $(if ($ok) { 'ok' } else { $err })
}
$err = 0; $ok = [P]::TryOpen([IntPtr]::Zero, 'EventLog', 0x20000, [ref]$err); "2.open_null_scm = $err"
# 이름 대소문자: 있는 서비스를 대문자로
$err = 0; $ok = [P]::TryOpen($scm, 'EVENTLOG', 0x20000, [ref]$err); "2.open_name['EVENTLOG'] RC = " + $(if ($ok) { 'ok' } else { $err })
[void][P]::CloseServiceHandle($scm)

# ③ 글자 왕복(OS 정규형)
$rt = [ordered]@{
  plan = $plan
  plan_O_SY = "O:SYG:SY$plan"
  hex_all = "O:SYD:(A;;0xF01FF;;;BA)"
  hex_dc = "O:SYD:(A;;0x2;;;IU)"
  hex_gw_mapped = "O:SYD:(A;;0x20002;;;IU)"
  hex_upper = "O:SYD:(A;;0X2;;;IU)"
  GA = "O:SYD:(A;;GA;;;IU)"; GW = "O:SYD:(A;;GW;;;IU)"; GX = "O:SYD:(A;;GX;;;IU)"; GR = "O:SYD:(A;;GR;;;IU)"
  KR = "O:SYD:(A;;KR;;;IU)"; KA = "O:SYD:(A;;KA;;;IU)"; FW = "O:SYD:(A;;FW;;;IU)"; FX = "O:SYD:(A;;FX;;;IU)"; FA = "O:SYD:(A;;FA;;;IU)"
  lower_sid = "O:SYD:(A;;LCRC;;;s-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887)"
  iu_full = "O:SYD:(A;;LCRC;;;S-1-5-4)"
  su_full = "O:SYD:(A;;LCRC;;;S-1-5-6)"
  x200 = "O:SYD:(A;;0x200;;;IU)"
  sync = "O:SYD:(A;;0x100000;;;IU)"
  null_dacl = "O:SYD:NO_ACCESS_CONTROL"
  empty = "O:SYD:"
  noD = "O:SY"
  cond = "O:SYD:(XA;;DC;;;WD;(Exists WIN://SYSAPPID))"
  obj = "O:SYD:(OA;;DC;00000000-0000-0000-0000-000000000001;;IU)"
  io = "O:SYD:(A;CIIO;DC;;;IU)(A;;LCRC;;;IU)"
  label = "O:SYD:(A;;LCRC;;;IU)S:(ML;;NW;;;HI)"
}
foreach ($kv in $rt.GetEnumerator()) { "3.rt[$($kv.Key)] = " + (Hide ([P]::RoundTrip($kv.Value))) }

# ④ AccessCheck — 같은 글자, 서비스 매핑과 키 매핑(내 토큰, 무엇을 받나)
$cases = [ordered]@{
  GX_WD = "O:SYG:SYD:(A;;GX;;;WD)"
  GR_WD = "O:SYG:SYD:(A;;GR;;;WD)"
  GW_WD = "O:SYG:SYD:(A;;GW;;;WD)"
  KR_WD = "O:SYG:SYD:(A;;KR;;;WD)"
  KX_WD = "O:SYG:SYD:(A;;KX;;;WD)"
  FW_WD = "O:SYG:SYD:(A;;FW;;;WD)"
  FX_WD = "O:SYG:SYD:(A;;FX;;;WD)"
  allow_then_deny = "O:SYG:SYD:(A;;GA;;;WD)(D;;DC;;;WD)"
  deny_then_allow = "O:SYG:SYD:(D;;DC;;;WD)(A;;GA;;;WD)"
  deny_gw_first = "O:SYG:SYD:(D;;GW;;;WD)(A;;GA;;;WD)"
  owner_me_empty = "O:MEG:SYD:"
  owner_me_ow_rc = "O:MEG:SYD:(A;;RC;;;OW)"
  null_dacl = "O:SYG:SYD:NO_ACCESS_CONTROL"
  cond_true = "O:SYG:SYD:(XA;;DC;;;WD;(Member_of {SID(WD)}))"
  cond_false = "O:SYG:SYD:(XA;;DC;;;WD;(Member_of {SID(SY)}))"
  obj_guid = "O:SYG:SYD:(OA;;DC;00000000-0000-0000-0000-000000000001;;WD)"
  io_only = "O:SYG:SYD:(A;CIIO;DC;;;WD)"
  iu = "O:SYG:SYD:(A;;DC;;;IU)"
  au = "O:SYG:SYD:(A;;DC;;;AU)"
  plan_as_me = "O:SYG:SY$plan"
}
foreach ($kv in $cases.GetEnumerator()) {
  $t = $kv.Value.Replace('O:ME', "O:$me")
  "4.ac[$($kv.Key)] svc_MAX=" + ([P]::Check($t, 0x2000000, $SVC_MAP)) + " svc_DC=" + ([P]::Check($t, 0x2, $SVC_MAP)) + " svc_WD=" + ([P]::Check($t, 0x40000, $SVC_MAP)) + " key_MAX=" + ([P]::Check($t, 0x2000000, $KEY_MAP))
}
foreach ($r in @('GA','GW','GX','GR','KR','KX','FW','FX','FR','FA')) {
  "6.mapped[$r] svc=" + ([P]::Mapped("D:(A;;$r;;;IU)", $SVC_MAP)) + " key=" + ([P]::Mapped("D:(A;;$r;;;IU)", $KEY_MAP))
}
"6.mapped[io_GA] svc=" + ([P]::Mapped("D:(A;CIIO;GA;;;IU)", $SVC_MAP))
"5.left = 바꾼 것 없음(만든 파일은 이 스크립트뿐)"
