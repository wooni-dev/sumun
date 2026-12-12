# [NET-5f] E849 real OS (normal user, read-only open attempts): an SCM-locked Security key of a Windows service.
# Opens HKLM\SYSTEM\CurrentControlSet\Services\<svc>\Security with READ_CONTROL, then each write-family bit
# (0x2, 0x4, 0x20, DELETE, WRITE_DAC, WRITE_OWNER) with options 0 (follow) and REG_OPTION_OPEN_LINK (8).
# Any handle that opens is closed at once and used for nothing else. Nothing is changed.
param([string]$Service = 'EventLog')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class N5f {
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern int RegOpenKeyExW(UIntPtr root, string sub, uint opt, uint sam, out UIntPtr h);
  [DllImport("advapi32.dll")]
  public static extern int RegCloseKey(UIntPtr h);
  public static readonly UIntPtr HKLM = new UIntPtr(0x80000002u);
  public static int Try(string path, uint opt, uint sam) {
    UIntPtr h;
    int r = RegOpenKeyExW(HKLM, path, opt, sam, out h);
    if (r == 0) RegCloseKey(h);
    return r;
  }
}
'@
$path = "SYSTEM\CurrentControlSet\Services\$Service\Security"
$rc = [N5f]::Try($path, 0, 0x20000)
"E849.key = HKLM\$path"
"E849.read_control = $rc"
$bits = @(0x2, 0x4, 0x20, 0x10000, 0x40000, 0x80000)
$res = @()
foreach ($b in $bits) {
  foreach ($o in @(0, 8)) {
    $r = [N5f]::Try($path, [uint32]$o, [uint32]$b)
    $res += [pscustomobject]@{ bit = ('0x{0:X}' -f $b); opt = $o; r = $r }
  }
}
"E849.write_opens = " + (($res | ForEach-Object { "$($_.bit)/$($_.opt)=$($_.r)" }) -join ' ')
$opened = @($res | Where-Object { $_.r -eq 0 }).Count
$non5 = @($res | Where-Object { $_.r -ne 5 }).Count
"E849.count = $($res.Count) opened = $opened non5 = $non5"
$ok = ($rc -eq 5) -and ($res.Count -eq 12) -and ($non5 -eq 0)
"E849 overall = " + ($(if ($ok) { 'OK' } else { 'FAIL' }))
