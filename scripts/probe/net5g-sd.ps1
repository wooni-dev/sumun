# [NET-5g] E850 실측(일반 권한, HKCU만 바꿈 — 끝에 모두 지움): Parameters 키에 SD를 거는 길마다 다시 읽은 SDDL.
# 도우미와 같은 꼴의 SDDL(주인 = 이 사용자 — 일반 권한은 BA를 주인으로 못 둠, 그 밖 ACE는 parameters_sddl과 같은 모양)로
#   A  RegCreateKeyExW(보안 속성)로 새로 만듦        — 도우미 params_create 길(새 설치)
#   B  상속 SD로 만든 키에 SetSecurityInfo(DACL|OWNER|GROUP|PROTECTED_DACL) — 도우미 params_set_sd 길(업데이트)
#   B2 A로 만든 키에 같은 SetSecurityInfo 한 번 더  — 업데이트를 두 번 한 꼴
#   C  상속 SD로 만든 키에 RegSetKeySecurity(DACL|OWNER|GROUP)
#   C2 B 뒤 키에 RegSetKeySecurity                    — 이미 AI 표시가 붙은 키를 되돌리는지
# 각 줄: 다시 읽은 SDDL(주인·그룹·DACL)과 sddl_form(원하는 SDDL)과 같은지.
param()
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class N5g {
  [StructLayout(LayoutKind.Sequential)]
  public struct SA { public int n; public IntPtr sd; public int inh; }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint rev, out IntPtr sd, out uint len);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint info, out IntPtr s, out uint len);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern int RegCreateKeyExW(UIntPtr root, string sub, uint res, string cls, uint opt, uint sam, ref SA sa, out UIntPtr h, out uint disp);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern int RegCreateKeyExW(UIntPtr root, string sub, uint res, string cls, uint opt, uint sam, IntPtr sa, out UIntPtr h, out uint disp);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern int RegOpenKeyExW(UIntPtr root, string sub, uint opt, uint sam, out UIntPtr h);
  [DllImport("advapi32.dll")]
  public static extern int RegCloseKey(UIntPtr h);
  [DllImport("advapi32.dll")]
  public static extern int RegGetKeySecurity(UIntPtr h, uint info, byte[] sd, ref uint len);
  [DllImport("advapi32.dll")]
  public static extern int RegSetKeySecurity(UIntPtr h, uint info, IntPtr sd);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern int RegDeleteTreeW(UIntPtr h, string sub);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern int RegDeleteKeyW(UIntPtr h, string sub);
  [DllImport("advapi32.dll")]
  public static extern bool GetSecurityDescriptorOwner(IntPtr sd, out IntPtr o, out int d);
  [DllImport("advapi32.dll")]
  public static extern bool GetSecurityDescriptorGroup(IntPtr sd, out IntPtr g, out int d);
  [DllImport("advapi32.dll")]
  public static extern bool GetSecurityDescriptorDacl(IntPtr sd, out int present, out IntPtr dacl, out int d);
  [DllImport("advapi32.dll")]
  public static extern uint SetSecurityInfo(IntPtr h, int type, uint info, IntPtr o, IntPtr g, IntPtr dacl, IntPtr sacl);
  [DllImport("kernel32.dll")]
  public static extern IntPtr LocalFree(IntPtr p);
  public static readonly UIntPtr HKCU = new UIntPtr(0x80000001u);
  public const uint PARTS = 7; // OWNER|GROUP|DACL
  public const uint PROT = 0x80000000;
  public const uint RC_WDAC_WO = 0x20000 | 0x40000 | 0x80000;
  public const uint KQV = 1;

  static IntPtr Parse(string s) {
    IntPtr sd; uint l;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(s, 1, out sd, out l)) throw new Exception("parse " + Marshal.GetLastWin32Error());
    return sd;
  }
  static string Text(IntPtr sd) {
    IntPtr p; uint l;
    if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, PARTS, out p, out l)) throw new Exception("text " + Marshal.GetLastWin32Error());
    string s = Marshal.PtrToStringUni(p); LocalFree(p); return s;
  }
  public static string Form(string sddl) { IntPtr sd = Parse(sddl); try { return Text(sd); } finally { LocalFree(sd); } }
  public static string Read(string path) {
    UIntPtr h; int r = RegOpenKeyExW(HKCU, path, 8, 0x20000, out h); // OPEN_LINK, READ_CONTROL
    if (r != 0) return "ERR open " + r;
    try {
      uint len = 4096; byte[] b = new byte[len];
      r = RegGetKeySecurity(h, PARTS, b, ref len);
      if (r != 0) return "ERR get " + r;
      GCHandle g = GCHandle.Alloc(b, GCHandleType.Pinned);
      try { return Text(g.AddrOfPinnedObject()); } finally { g.Free(); }
    } finally { RegCloseKey(h); }
  }
  public static int CreateWith(string path, string sddl) {
    IntPtr sd = Parse(sddl);
    try {
      SA sa = new SA(); sa.n = Marshal.SizeOf(typeof(SA)); sa.sd = sd; sa.inh = 0;
      UIntPtr h; uint disp;
      int r = RegCreateKeyExW(HKCU, path, 0, null, 0, KQV, ref sa, out h, out disp);
      if (r == 0) { RegCloseKey(h); if (disp != 1) return 183; }
      return r;
    } finally { LocalFree(sd); }
  }
  public static int CreatePlain(string path) {
    UIntPtr h; uint disp;
    int r = RegCreateKeyExW(HKCU, path, 0, null, 0, KQV, IntPtr.Zero, out h, out disp);
    if (r == 0) RegCloseKey(h);
    return r;
  }
  public static int SetInfo(string path, string sddl) {
    IntPtr sd = Parse(sddl);
    try {
      IntPtr o, g, d; int x, present;
      GetSecurityDescriptorOwner(sd, out o, out x);
      GetSecurityDescriptorGroup(sd, out g, out x);
      GetSecurityDescriptorDacl(sd, out present, out d, out x);
      UIntPtr h; int r = RegOpenKeyExW(HKCU, path, 8, RC_WDAC_WO, out h);
      if (r != 0) return r;
      try { return (int)SetSecurityInfo((IntPtr)(long)(ulong)h, 4 /*SE_REGISTRY_KEY*/, PARTS | PROT, o, g, d, IntPtr.Zero); }
      finally { RegCloseKey(h); }
    } finally { LocalFree(sd); }
  }
  public static int RegSet(string path, string sddl) {
    IntPtr sd = Parse(sddl);
    try {
      UIntPtr h; int r = RegOpenKeyExW(HKCU, path, 8, RC_WDAC_WO, out h);
      if (r != 0) return r;
      try { return RegSetKeySecurity(h, PARTS, sd); } finally { RegCloseKey(h); }
    } finally { LocalFree(sd); }
  }
  public static int DeleteTree(string path) { return RegDeleteTreeW(HKCU, path); }
  public static int DeleteKey(string path) { return RegDeleteKeyW(HKCU, path); }
}
'@
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$svc = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
# parameters_sddl()과 같은 모양 — 주인만 이 사용자, BA 자리에 이 사용자(일반 권한은 BA 주인·BA로 지우기 불가)
$want = "O:${me}G:SYD:P(A;;KA;;;SY)(A;;KA;;;$me)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;$svc)"
$form = [N5g]::Form($want)
$rand = -join ((48..57) + (97..102) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$root = "Software\sumun-net5g-$rand"
"E850.root = HKCU\$root"
"E850.want_form = $form"
$null = [N5g]::CreatePlain($root)
try {
  $rows = @()
  # A
  $r = [N5g]::CreateWith("$root\a", $want); $s = [N5g]::Read("$root\a")
  $rows += [pscustomobject]@{ k = 'A create_sa'; r = $r; s = $s }
  # B
  $r1 = [N5g]::CreatePlain("$root\b"); $before = [N5g]::Read("$root\b")
  "E850.b_before = $before"
  $r = [N5g]::SetInfo("$root\b", $want); $s = [N5g]::Read("$root\b")
  $rows += [pscustomobject]@{ k = 'B setsecurityinfo_on_inherited'; r = "$r1/$r"; s = $s }
  # B2
  $r = [N5g]::SetInfo("$root\a", $want); $s = [N5g]::Read("$root\a")
  $rows += [pscustomobject]@{ k = 'B2 setsecurityinfo_on_A'; r = $r; s = $s }
  # C
  $r1 = [N5g]::CreatePlain("$root\c")
  $r = [N5g]::RegSet("$root\c", $want); $s = [N5g]::Read("$root\c")
  $rows += [pscustomobject]@{ k = 'C regsetkeysecurity_on_inherited'; r = "$r1/$r"; s = $s }
  # C2
  $r = [N5g]::RegSet("$root\b", $want); $s = [N5g]::Read("$root\b")
  $rows += [pscustomobject]@{ k = 'C2 regsetkeysecurity_on_B'; r = $r; s = $s }
  foreach ($x in $rows) { "E850.$($x.k) r=$($x.r) same=$($x.s -eq $form) sddl=$($x.s)" }
} finally {
  $d = [N5g]::DeleteTree($root); $d2 = [N5g]::DeleteKey($root)
  $left = Test-Path "HKCU:\$root"
  "E850.cleanup tree=$d key=$d2 left=$left"
}
