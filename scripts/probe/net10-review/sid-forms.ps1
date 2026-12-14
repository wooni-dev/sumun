# NET-10 보안 검토 실측: SID 글자 꼴·이름 조회 결과 종류(일반 권한, 읽기만)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\probe\net10-review\sid-forms.ps1
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Lk {
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool LookupAccountNameW(string sys, string name, byte[] sid, ref uint cb, StringBuilder dom, ref uint cd, out int use);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool LookupAccountSidW(string sys, byte[] sid, StringBuilder name, ref uint cn, StringBuilder dom, ref uint cd, out int use);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool ConvertStringSidToSidW(string s, out IntPtr sid);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr s);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  public static string ByName(string n) {
    byte[] sid = new byte[256]; uint cb = 256; var dom = new StringBuilder(256); uint cd = 256; int use;
    if (!LookupAccountNameW(null, n, sid, ref cb, dom, ref cd, out use)) return "실패 " + Marshal.GetLastWin32Error();
    var s = new System.Security.Principal.SecurityIdentifier(sid, 0);
    return s.Value + " 종류=" + use + " 도메인=" + dom;
  }
  public static string BySid(string text) {
    var s = new System.Security.Principal.SecurityIdentifier(text);
    byte[] b = new byte[s.BinaryLength]; s.GetBinaryForm(b, 0);
    var name = new StringBuilder(256); uint cn = 256; var dom = new StringBuilder(256); uint cd = 256; int use;
    if (!LookupAccountSidW(null, b, name, ref cn, dom, ref cd, out use)) return "실패 " + Marshal.GetLastWin32Error();
    return dom + "\\" + name + " 종류=" + use;
  }
  public static string RoundTrip(string text) {
    IntPtr p;
    if (!ConvertStringSidToSidW(text, out p)) return "거부 " + Marshal.GetLastWin32Error();
    IntPtr q; ConvertSidToStringSidW(p, out q);
    string r = Marshal.PtrToStringUni(q); LocalFree(q); LocalFree(p); return "정규형 " + r;
  }
}
"@
$me = "$env:USERDOMAIN\$env:USERNAME"
"== 이름 → SID (LookupAccountNameW)"
foreach ($n in @($me, "AzureAD\$env:USERNAME", "AzureAD\", "AzureAD", "Window Manager\DWM-1", "Font Driver Host\UMFD-1", "NT AUTHORITY\SYSTEM", "NT AUTHORITY\Authenticated Users", "BUILTIN\Administrators", "NT VIRTUAL MACHINE\Virtual Machines", "MicrosoftAccount\x@example.com")) {
  "{0,-40} -> {1}" -f $n, [Lk]::ByName($n)
}
"== SID → 이름 (LookupAccountSidW)"
foreach ($s in @("S-1-12-1", "S-1-12-1-1-2-3-4", "S-1-12-1-4294967295-4294967295-4294967295-4294967295", "S-1-12-2-1-2-3-4", "S-1-5-90-0-1", "S-1-5-96-0-1")) {
  "{0,-60} -> {1}" -f $s, [Lk]::BySid($s)
}
"== 글자 꼴 → 정규형 (ConvertStringSidToSidW → ConvertSidToStringSidW)"
foreach ($s in @("S-1-12-1-1-2-3-4", "s-1-12-1-1-2-3-4", "S-1-12-1-01-2-3-4", "S-1-12-1-0x10-2-3-4", "S-1-12-1-4294967296-2-3-4", "S-1-12-1-1-2-3-4-5", "S-1-12-1-1-2-3", "S-1-0xC-1-1-2-3-4", "S-1-12-01-1-2-3-4", " S-1-12-1-1-2-3-4", "S-1-12-1-1-2-3-4 ", "S-1-12-1--2-3-4", "S-1-12-1-1-2-3-4-", "S-1-000012-1-1-2-3-4")) {
  "{0,-34} -> {1}" -f "[$s]", [Lk]::RoundTrip($s)
}
