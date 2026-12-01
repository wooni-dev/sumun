# [NET-4] review probe (separate-context security reviewer, 2026-12-01). Normal user only.
# Creates files only under %TEMP%\sumun-net4-review-<rand> and deletes them at the end.
# Creates temporary pipes \\.\pipe\sumun-net4-review-<rand>-* and closes them. No registry, no service, no admin, no outside connection.
# Child processes: one helper powershell (A) and one sleeping powershell (B) for part 1, suspended copies of cmd.exe for part 2 (never run, terminated).
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net4-review\net4-probe.ps1
$ErrorActionPreference = 'Continue'
$rand = -join ((48..57) + (97..102) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$root = Join-Path $env:TEMP "sumun-net4-review-$rand"
New-Item -ItemType Directory $root | Out-Null
$cs = @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class N4 {
  [StructLayout(LayoutKind.Sequential)] public struct SA { public int nLength; public IntPtr sd; public int inherit; }
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="CreateNamedPipeW")] public static extern IntPtr PipeSA(string name, uint openMode, uint pipeMode, uint maxInst, uint outBuf, uint inBuf, uint timeout, ref SA sa);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="CreateNamedPipeW")] public static extern IntPtr Pipe(string name, uint openMode, uint pipeMode, uint maxInst, uint outBuf, uint inBuf, uint timeout, IntPtr sa);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetNamedPipeServerProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetNamedPipeServerSessionId(IntPtr h, out uint sid);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool WriteFile(IntPtr h, byte[] b, uint n, out uint w, IntPtr ov);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool ReadFile(IntPtr h, byte[] b, uint n, out uint r, IntPtr ov);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool ImpersonateNamedPipeClient(IntPtr h);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool RevertToSelf();
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentThread();
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool OpenThreadToken(IntPtr t, uint acc, bool self, out IntPtr tok);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetTokenInformation(IntPtr t, int cls, out int val, int len, out int ret);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint rev, out IntPtr sd, IntPtr size);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint info, out IntPtr s, IntPtr len);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern uint GetSecurityInfo(IntPtr h, int type, uint info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl, out IntPtr sd);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint acc, bool inh, uint pid);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder sb, ref uint len);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern uint GetShortPathNameW(string l, StringBuilder s, uint n);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool CreateHardLinkW(string link, string target, IntPtr sa);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct SI { public int cb; public string r; public string d; public string t; public int x, y, xs, ys, xc, yc, fill, flags; public short show, r2; public IntPtr r3, hin, hout, herr; }
  [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hp, ht; public uint pid, tid; }
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateProcess(IntPtr h, uint code);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr OpenSCManagerW(string m, string d, uint acc);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr OpenServiceW(IntPtr scm, string name, uint acc);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool QueryServiceStatusEx(IntPtr s, int level, byte[] buf, int size, out int need);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool CloseServiceHandle(IntPtr h);
  // run 2: wrappers read the last error right after the call (run 1 read it from PowerShell and got 203 from PowerShell's own calls),
  // and pass real null strings (PowerShell turned $null into "" for OpenSCManagerW / CreateProcessW cwd).
  public static IntPtr OpenC(string n, uint acc, uint flags, out int err) { IntPtr h = CreateFileW(n, acc, 0, IntPtr.Zero, 3, flags, IntPtr.Zero); err = Marshal.GetLastWin32Error(); return h; }
  public static IntPtr PipeE(string n, uint om, uint maxInst, IntPtr sd, bool inherit, out int err) {
    SA sa = new SA(); sa.nLength = Marshal.SizeOf(typeof(SA)); sa.sd = sd; sa.inherit = inherit ? 1 : 0;
    IntPtr h = PipeSA(n, om, 0, maxInst, 4096, 4096, 0, ref sa); err = Marshal.GetLastWin32Error(); return h;
  }
  public static bool Launch(string app, out PI pi, out int err) {
    SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI));
    bool ok = CreateProcessW(app, new StringBuilder("\"x\" /c exit"), IntPtr.Zero, IntPtr.Zero, false, 0x08000004, IntPtr.Zero, null, ref si, out pi);
    err = Marshal.GetLastWin32Error(); return ok;
  }
  public static void Kill(PI pi) { TerminateProcess(pi.hp, 0); CloseHandle(pi.hp); CloseHandle(pi.ht); }
  public static string Img(uint pid, uint flags) {
    IntPtr hp = OpenProcess(0x1000, false, pid); if (hp == IntPtr.Zero) return "open_err=" + Marshal.GetLastWin32Error();
    StringBuilder b = new StringBuilder(2048); uint n = 2048; bool ok = QueryFullProcessImageNameW(hp, flags, b, ref n); int e = Marshal.GetLastWin32Error(); CloseHandle(hp);
    return ok ? b.ToString() : "q_err=" + e;
  }
  public static string ServerPid(IntPtr h) {
    uint p, s; bool a = GetNamedPipeServerProcessId(h, out p); int e1 = Marshal.GetLastWin32Error(); bool b = GetNamedPipeServerSessionId(h, out s);
    return a ? (p + " session=" + (b ? s.ToString() : "err")) : ("err=" + e1);
  }
  public static string Sqos(string n, uint access, uint flags, bool write) {
    int se; IntPtr s = PipeE(n, 3, 1, IntPtr.Zero, false, out se); if (s == new IntPtr(-1)) return "server_err=" + se;
    int ce; IntPtr c = OpenC(n, access, flags, out ce); if (c == new IntPtr(-1)) { CloseHandle(s); return "client_err=" + ce; }
    uint w = 0, r = 0;
    if (write) { WriteFile(c, new byte[] { 0x41 }, 1, out w, IntPtr.Zero); byte[] buf = new byte[4]; ReadFile(s, buf, 4, out r, IntPtr.Zero); }
    bool imp = ImpersonateNamedPipeClient(s); int ie = imp ? 0 : Marshal.GetLastWin32Error();
    string lvl = "n/a"; int te = 0;
    if (imp) { IntPtr tok; if (OpenThreadToken(GetCurrentThread(), 8, true, out tok)) { int v, rl; GetTokenInformation(tok, 9, out v, 4, out rl); lvl = v.ToString(); CloseHandle(tok); } else { te = Marshal.GetLastWin32Error(); } RevertToSelf(); }
    CloseHandle(c); CloseHandle(s);
    return "wrote=" + w + " server_read=" + r + " impersonate_ok=" + imp + " imp_err=" + ie + " open_thread_token_err=" + te + " level=" + lvl;
  }
  public static string Svc(string name, uint acc, out uint pidOut) {
    pidOut = 0; IntPtr scm = OpenSCManagerW(null, null, 1); if (scm == IntPtr.Zero) return "scm_err=" + Marshal.GetLastWin32Error();
    IntPtr h = OpenServiceW(scm, name, acc); int e = Marshal.GetLastWin32Error();
    if (h == IntPtr.Zero) { CloseServiceHandle(scm); return "open_err=" + e; }
    string r = "ok";
    if ((acc & 4) != 0) { byte[] buf = new byte[64]; int need; if (QueryServiceStatusEx(h, 0, buf, 64, out need)) { pidOut = BitConverter.ToUInt32(buf, 28); r = "ok state=" + BitConverter.ToUInt32(buf, 4) + " pid=" + pidOut; } else { r = "q_err=" + Marshal.GetLastWin32Error(); } }
    CloseServiceHandle(h); CloseServiceHandle(scm); return r;
  }
  public static string SdOf(IntPtr h, uint info) {
    IntPtr sd; uint r = GetSecurityInfo(h, 6, info, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out sd);
    if (r != 0) return "ERR " + r;
    IntPtr s; if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, info, out s, IntPtr.Zero)) { LocalFree(sd); return "CONVERR"; }
    string t = Marshal.PtrToStringUni(s); LocalFree(s); LocalFree(sd); return t;
  }
}
'@
$csPath = Join-Path $root 'n4.cs'
Set-Content -Path $csPath -Value $cs -Encoding ascii
Add-Type -Path $csPath
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$uname = $env:USERNAME
function Mask([string]$s) {
  if ($null -eq $s) { return '' }
  $s = $s.Replace($me, 'OWN')
  $s = [regex]::Replace($s, [regex]::Escape($root), '<ROOT>', 'IgnoreCase')
  $s = [regex]::Replace($s, [regex]::Escape($uname), '<U>', 'IgnoreCase')
  return $s
}
function W($k, $v) { Write-Output ("{0} = {1}" -f $k, (Mask "$v")) }
function LE { [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
$INV = [IntPtr](-1)
$prefix = "\\.\pipe\sumun-net4-review-$rand"
$GR = [uint32]2147483648   # GENERIC_READ
$GRW = [uint32]3221225472  # GENERIC_READ|GENERIC_WRITE
W '0.integrity' ((whoami /groups | Select-String 'Mandatory Label') -replace '\s+', ' ')

# ---------- 1. pipe server PID after the creating process exits and another process holds the inherited handle ----------
$aScript = Join-Path $root 'a.ps1'
Set-Content -Path $aScript -Encoding ascii -Value @'
param($cs, $name, $out)
Add-Type -Path $cs
$sa = New-Object N4+SA
$sa.nLength = [Runtime.InteropServices.Marshal]::SizeOf([type][N4+SA])
$sa.inherit = 1
$h = [N4]::PipeSA($name, 0x80003, 0, 1, 4096, 4096, 0, [ref]$sa)
if ($h -eq [IntPtr](-1)) { ("A_ERR " + [Runtime.InteropServices.Marshal]::GetLastWin32Error()) | Out-File $out -Encoding ascii; exit 1 }
$psi = New-Object Diagnostics.ProcessStartInfo
$psi.FileName = 'powershell.exe'
$psi.Arguments = '-NoProfile -Command Start-Sleep 40'
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$b = [Diagnostics.Process]::Start($psi)
("A=" + $PID + " B=" + $b.Id) | Out-File $out -Encoding ascii
'@
$xname = "$prefix-xfer"
$outF = Join-Path $root 'a.out'
# run 2: do not use Start-Process -Wait (it may wait for the descendant B too); wait for A only.
$pa = Start-Process powershell.exe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $aScript, $csPath, $xname, $outF) -PassThru -WindowStyle Hidden
$pa.WaitForExit(20000) | Out-Null
$aOut = if (Test-Path $outF) { (Get-Content $outF -Raw).Trim() } else { 'no output' }
W '1.helper_output' $aOut
$apid = 0; $bpid = 0
if ($aOut -match 'A=(\d+) B=(\d+)') { $apid = [uint32]$Matches[1]; $bpid = [uint32]$Matches[2] }
$aAlive = $null -ne (Get-Process -Id $apid -ErrorAction SilentlyContinue)
$bAlive = $null -ne (Get-Process -Id $bpid -ErrorAction SilentlyContinue)
$e = 0; $h = [N4]::OpenC($xname, $GR, 0, [ref]$e)
if ($h -ne $INV) {
  $spText = [N4]::ServerPid($h)
  $sp = 0; if ($spText -match '^(\d+)') { $sp = [uint32]$Matches[1] }
  $who = if ($sp -eq $apid) { 'creator_A' } elseif ($sp -eq $bpid) { 'holder_B' } else { 'other' }
  W '1.xfer_client_open' "ok server_pid=$who ($spText) A_alive_at_query=$aAlive B_alive=$bAlive img_of_reported_pid=$([N4]::Img($sp, 0))"
  [void][N4]::CloseHandle($h)
} else { W '1.xfer_client_open' "err=$e A_alive=$aAlive B_alive=$bAlive" }
if ($bpid -ne 0) { Stop-Process -Id $bpid -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
$e = 0; $h = [N4]::OpenC($xname, $GR, 0, [ref]$e)
W '1.after_B_killed_open_err(2=gone)' $(if ($h -ne $INV) { [void][N4]::CloseHandle($h); 'opened?!' } else { $e })

# ---------- 2. image path forms seen by QueryFullProcessImageNameW (suspended processes, never run) ----------
$long = Join-Path $root 'Long Folder Name For Short Test'
New-Item -ItemType Directory $long | Out-Null
$exe = Join-Path $long 'probe-long-name-image.exe'
Copy-Item "$env:SystemRoot\System32\cmd.exe" $exe
Copy-Item "$env:SystemRoot\System32\cmd.exe" (Join-Path $long 'rename-before.exe')
$sb = New-Object Text.StringBuilder 1024
[void][N4]::GetShortPathNameW($exe, $sb, 1024); $short = $sb.ToString()
$hl = Join-Path $long 'hardlink-image.exe'
W '2.hardlink_create' ([N4]::CreateHardLinkW($hl, $exe, [IntPtr]::Zero))
W '2.short_path' $short
$variants = [ordered]@{
  long = $exe; short = $short; qq = "\?\$exe"; dot = "\.\$exe"; fwd = $exe.Replace('\', '/'); upper = $exe.ToUpper(); hardlink = $hl
}
foreach ($k in $variants.Keys) {
  $pinfo = New-Object N4+PI; $e = 0
  if ([N4]::Launch($variants[$k], [ref]$pinfo, [ref]$e)) {
    W "2.img[$k]" ("win32=" + [N4]::Img($pinfo.pid, 0) + " | native=" + [N4]::Img($pinfo.pid, 1)); [N4]::Kill($pinfo)
  } else { W "2.img[$k]" "launch_err=$e" }
}
$pinfo = New-Object N4+PI; $e = 0
if ([N4]::Launch((Join-Path $long 'rename-before.exe'), [ref]$pinfo, [ref]$e)) {
  $ren = $true; try { Rename-Item (Join-Path $long 'rename-before.exe') 'rename-after.exe' -ErrorAction Stop } catch { $ren = $_.Exception.Message }
  W '2.img[renamed_while_running]' ("rename_ok=$ren win32=" + [N4]::Img($pinfo.pid, 0))
  [N4]::Kill($pinfo)
} else { W '2.img[renamed_while_running]' "launch_err=$e" }

# ---------- 3. what a fake DUPLEX server gets from ImpersonateNamedPipeClient per client open style ----------
foreach ($c in @(@('default_read', $GR, 0, $false), @('default_rw_write', $GRW, 0, $true), @('ident_read', $GR, 0x110000, $false), @('ident_rw_write', $GRW, 0x110000, $true),
    @('ident_effective_read', $GR, 0x190000, $false), @('imperson_read', $GR, 0x120000, $false), @('deleg_read', $GR, 0x130000, $false), @('anon_read', $GR, 0x100000, $false))) {
  W "3.sqos[$($c[0])]" ([N4]::Sqos("$prefix-sqos-$($c[0])", [uint32]$c[1], [uint32]$c[2], [bool]$c[3]))
}

# ---------- 4. can a normal user forge the pipe OWNER / copy the service DACL; what does the client see ----------
$svc = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
$dacl = "D:P(A;;FA;;;SY)(A;;FA;;;$svc)(A;;0x120189;;;IU)(A;;FA;;;$me)(A;;RC;;;OW)"
$i = 0
foreach ($o in @('O:LS', 'O:SY', 'O:BA', "O:$svc", '')) {
  $i++
  $sdp = [IntPtr]::Zero
  if (-not [N4]::ConvertStringSecurityDescriptorToSecurityDescriptorW("$o$dacl", 1, [ref]$sdp, [IntPtr]::Zero)) { W "4.owner[$o]" 'sddl_err'; continue }
  $se = 0; $s = [N4]::PipeE("$prefix-own$i", 0x80002, 1, $sdp, $false, [ref]$se)
  if ($s -eq $INV) { W "4.owner[$o]" "create_err=$se" }
  else {
    $ce = 0; $c = [N4]::OpenC("$prefix-own$i", $GR, 0, [ref]$ce)
    if ($c -ne $INV) { W "4.owner[$o]" ("create_ok client_sees=" + [N4]::SdOf($c, 5)); [void][N4]::CloseHandle($c) } else { W "4.owner[$o]" "create_ok client_err=$ce" }
    [void][N4]::CloseHandle($s)
  }
  [void][N4]::LocalFree($sdp)
}

# ---------- 6. SCM: service PID / config query and process path open for running LocalService services ----------
$x = [uint32]0
W '6.sumun_collector_query_status' ([N4]::Svc('sumun-collector', 4, [ref]$x))
$svcs = @(Get-CimInstance Win32_Service | Where-Object { $_.StartName -match 'LocalService' -and $_.State -eq 'Running' })
$st = @{ status_ok = 0; pid_match = 0; config_ok = 0; proc_ok = 0; path_sys32 = 0 }
$errs = @{}
$pids = @{}
foreach ($v in $svcs) {
  $sp = [uint32]0
  $r = [N4]::Svc($v.Name, 4, [ref]$sp)
  if ($r -like 'ok*') { $st.status_ok++; if ($sp -eq [uint32]$v.ProcessId) { $st.pid_match++ } } else { $errs["status:$r"] = 1 + [int]$errs["status:$r"] }
  $r = [N4]::Svc($v.Name, 1, [ref]$sp)
  if ($r -like 'ok*') { $st.config_ok++ } else { $errs["config:$r"] = 1 + [int]$errs["config:$r"] }
  $pids[[uint32]$v.ProcessId] = 1
}
foreach ($p in $pids.Keys) {
  $r = [N4]::Img($p, 0)
  if ($r -like 'open_err=*' -or $r -like 'q_err=*') { $errs["proc:$r"] = 1 + [int]$errs["proc:$r"] } else { $st.proc_ok++; if ($r -match '\System32\') { $st.path_sys32++ } }
}
W '6.localservice_running' ("services=$($svcs.Count) status_ok=$($st.status_ok) pid_match=$($st.pid_match) config_ok=$($st.config_ok) distinct_pids=$($pids.Count) proc_path_ok=$($st.proc_ok) path_in_system32=$($st.path_sys32)")
W '6.errors' (($errs.GetEnumerator() | ForEach-Object { "$($_.Key)x$($_.Value)" }) -join ' ')

# ---------- 7. strings in built app binaries (read only) ----------
function CountStr([string]$file, [string]$s) {
  $t = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($file))
  $n = 0; $i = 0
  while (($i = $t.IndexOf($s, $i, [StringComparison]::Ordinal)) -ge 0) { $n++; $i++ }
  return $n
}
$repo = Split-Path (Split-Path (Split-Path $PSScriptRoot))
foreach ($b in @('release', 'debug')) {
  $f = Join-Path $repo "target\$b\sumun.exe"
  if (Test-Path $f) {
    $parts = foreach ($s in @('SUMUN_TEST_SYSPROXY', 'SUMUN_TEST_COLLECTOR_PIPE', 'sumun-collector', 'GetNamedPipeServerProcessId', 'QueryServiceStatusEx')) { "$s=" + (CountStr $f $s) }
    W "7.strings[$b sumun.exe $((Get-Item $f).LastWriteTime.ToString('s'))]" ($parts -join ' ')
  }
}

# ---------- cleanup ----------
$leftPipes = @([IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_ -like '*sumun-net4-review-*' }).Count
W 'cleanup.remaining_review_pipes' $leftPipes
if ($bpid -ne 0) { W 'cleanup.B_alive' ($null -ne (Get-Process -Id $bpid -ErrorAction SilentlyContinue)) }
Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue
W 'cleanup.temp_dir_left' (Test-Path $root)
