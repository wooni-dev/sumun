# NET-3c 보안 검토 2(2026-11-30) — 일반 권한. 주인(owner)의 숨은 권한(READ_CONTROL·WRITE_DAC)이 파일·파이프에서 어떻게 되는지.
#  (CreateFile 핸들로 WRITE_DAC 열기는 SYNCHRONIZE가 붙어 주인도 5 — 그래서 이름으로 바꾸기도 함)
#  a. %TEMP% 아래 새 폴더에 파일을 만들고 DACL을 D:P(A;;FA;;;SY)로(나에게 ACE 없음) → 주인인 내가 WRITE_DAC로 열어 DACL을 되돌릴 수 있는지
#  b. 같은 파일에 OWNER RIGHTS(OW) ACE (A;;RC;;;OW)를 더한 판 → 막히는지
#  c. 파이프: 내가 주인이고 ACE가 없는 파이프(나가기·양방향)를 이름으로 DACL 바꾸기(SetNamedSecurityInfo) → 그 뒤 같은 이름 인스턴스 더하기. OW ACE 판도
#  d. icacls가 빈 출력을 낸 폴더(LocalService 프로필·Windows\Temp)의 실제 오류
# 끝에 만든 폴더를 지우고 남은 수를 출력한다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3c-review\net3c-owner.ps1
$ErrorActionPreference = 'Continue'
$own = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Hide([string]$s) { return $s.Replace($own, 'OWN') }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class O3c {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateNamedPipeW(string n, uint o, uint m, uint mx, uint ob, uint ib, uint t, ref SA sa);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint r, out IntPtr sd, IntPtr n);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetSecurityDescriptorDacl(IntPtr sd, out bool present, out IntPtr dacl, out bool def);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] public static extern uint SetNamedSecurityInfoW(string n, int ty, uint i, IntPtr o, IntPtr g, IntPtr d, IntPtr s);
  [DllImport("advapi32.dll")] public static extern uint SetSecurityInfo(IntPtr h, int ty, uint i, IntPtr o, IntPtr g, IntPtr d, IntPtr s);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct SA { public int n; public IntPtr sd; public int inh; }
  static IntPtr Dacl(string sddl, out IntPtr sd) { ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero); bool p, d; IntPtr a; GetSecurityDescriptorDacl(sd, out p, out a, out d); return a; }
  public static uint SetFileDacl(string path, string sddl) { IntPtr sd; IntPtr a = Dacl(sddl, out sd); uint r = SetNamedSecurityInfoW(path, 1, 4 | 0x80000000, IntPtr.Zero, IntPtr.Zero, a, IntPtr.Zero); LocalFree(sd); return r; }
  public static string Open(string path, uint access) {
    IntPtr h = CreateFileW(path, access, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
    if (h == new IntPtr(-1)) return "open_err=" + Marshal.GetLastWin32Error();
    CloseHandle(h); return "open_ok";
  }
  public static string Rewrite(string path, string sddl) {
    IntPtr h = CreateFileW(path, 0x40000 | 0x20000, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
    if (h == new IntPtr(-1)) return "open_err=" + Marshal.GetLastWin32Error();
    IntPtr sd; IntPtr a = Dacl(sddl, out sd);
    uint r = SetSecurityInfo(h, 1, 4 | 0x80000000, IntPtr.Zero, IntPtr.Zero, a, IntPtr.Zero);
    LocalFree(sd); CloseHandle(h); return "open_ok set_err=" + r;
  }
  public static uint RewriteByName(string path, string sddl) { IntPtr sd; IntPtr a = Dacl(sddl, out sd); uint r = SetNamedSecurityInfoW(path, 1, 4 | 0x80000000, IntPtr.Zero, IntPtr.Zero, a, IntPtr.Zero); LocalFree(sd); return r; }
  public static IntPtr Pipe2(string name, string sddl, uint openMode) {
    IntPtr sd; ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero);
    SA sa = new SA(); sa.n = Marshal.SizeOf(typeof(SA)); sa.sd = sd;
    IntPtr h = CreateNamedPipeW(name, openMode, 8u, 255, 4096, 4096, 0, ref sa); LocalFree(sd); return h;
  }
  public static IntPtr Pipe(string name, string sddl, uint openMode) {
    IntPtr sd; ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero);
    SA sa = new SA(); sa.n = Marshal.SizeOf(typeof(SA)); sa.sd = sd;
    IntPtr h = CreateNamedPipeW(name, openMode | 0x80000u, 8u, 255, 4096, 4096, 0, ref sa); LocalFree(sd); return h;
  }
}
'@
$tag = [Guid]::NewGuid().ToString('N').Substring(0, 8)
$t = Join-Path $env:TEMP "sumun-net3c-owner-$tag"
New-Item -ItemType Directory $t | Out-Null
foreach ($c in @(@('noOW', 'D:P(A;;FA;;;SY)'), @('withOW', 'D:P(A;;FA;;;SY)(A;;RC;;;OW)'))) {
  $f = "$t\rec-$($c[0]).txt"; Set-Content $f 'sumun-collector-1-00000000'
  $set = [O3c]::SetFileDacl($f, $c[1])
  $read = [O3c]::Open($f, [uint32]2147483648)
  $owner = Hide ((Get-Acl $f -ErrorAction SilentlyContinue).Owner + ' ' + (New-Object Security.Principal.NTAccount((Get-Acl $f).Owner)).Translate([Security.Principal.SecurityIdentifier]).Value)
  $rw = [O3c]::Rewrite($f, "D:(A;;FA;;;$own)")
  $rwn = [O3c]::RewriteByName($f, "D:(A;;FA;;;$own)")
  $read2 = [O3c]::Open($f, [uint32]2147483648)
  "a/b.file_owner[$($c[0])] set=$set generic_read=$read owner=$owner owner_rewrite_handle=$rw owner_rewrite_by_name=$rwn generic_read_after=$read2"
}
# c. 파이프
foreach ($m in @(@('outbound', 2), @('duplex', 3))) {
  $name = "\\.\pipe\sumun-net3c-owner-$tag-$($m[0])"
  $h = [O3c]::Pipe($name, 'D:P(A;;FA;;;SY)', [uint32]$m[1])
  if ($h -eq [IntPtr](-1)) { "c.pipe[$($m[0])] create_fail"; continue }
  $byname = [O3c]::RewriteByName($name, "D:(A;;FA;;;$own)")
  $h2 = [O3c]::Pipe2($name, 'D:(A;;FA;;;SY)', [uint32]$m[1])
  $added = ($h2 -ne [IntPtr](-1)); if ($added) { [void][O3c]::CloseHandle($h2) }
  "c.pipe[$($m[0])] createfile_rc=" + [O3c]::Open($name, 0x20000) + " owner_rewrite_by_name=$byname add_instance_after=$added"
  [void][O3c]::CloseHandle($h)
  # OW 판
  $name2 = "$name-ow"
  $h3 = [O3c]::Pipe($name2, 'D:P(A;;FA;;;SY)(A;;RC;;;OW)', [uint32]$m[1])
  $byname2 = [O3c]::RewriteByName($name2, "D:(A;;FA;;;$own)")
  $h4 = [O3c]::Pipe2($name2, 'D:(A;;FA;;;SY)', [uint32]$m[1])
  $added2 = ($h4 -ne [IntPtr](-1)); if ($added2) { [void][O3c]::CloseHandle($h4) }
  "c.pipe_ow[$($m[0])] owner_rewrite_by_name=$byname2 add_instance_after=$added2"
  [void][O3c]::CloseHandle($h3)
}
# d. icacls 오류
foreach ($p in 'C:\Windows\ServiceProfiles\LocalService', 'C:\Windows\ServiceProfiles\LocalService\AppData\Local', 'C:\Windows\Temp') {
  "d.icacls[$p] = " + ((icacls $p 2>&1 | ForEach-Object { "$_".Trim() } | Where-Object { $_ }) -join ' | ')
}
Get-ChildItem $t | ForEach-Object { [void][O3c]::SetFileDacl($_.FullName, "D:(A;;FA;;;$own)") }
Get-ChildItem $t | ForEach-Object { try { [IO.File]::Delete($_.FullName) } catch {} }
Remove-Item -Recurse -Force $t
"cleanup_left = " + (Test-Path $t) + " pipes_left = " + @([IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_ -like "*sumun-net3c-owner-$tag*" }).Count
