# [NET-3 review] Named pipe behaviour probe (normal user, no PC setting changes).
# Creates temporary named pipes \\.\pipe\sumun-net3-review-<random>-<case> only; all handles are closed at the end.
# Does NOT print user name, computer name or IP addresses.
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3-review\net3-pipe-probe.ps1
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class P3 {
    const uint PIPE_ACCESS_INBOUND = 1, PIPE_ACCESS_OUTBOUND = 2, PIPE_ACCESS_DUPLEX = 3;
    public const uint FIRST = 0x00080000; // FILE_FLAG_FIRST_PIPE_INSTANCE
    public const uint REJECT_REMOTE = 0x8; // PIPE_REJECT_REMOTE_CLIENTS (pipe mode)
    const uint GENERIC_READ = 0x80000000, GENERIC_WRITE = 0x40000000;
    const uint OPEN_EXISTING = 3;
    static readonly IntPtr INVALID = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential)]
    struct SA { public int nLength; public IntPtr sd; public int inherit; }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateNamedPipeW(string name, uint openMode, uint pipeMode, uint maxInst, uint outBuf, uint inBuf, uint timeout, IntPtr sa);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool WriteFile(IntPtr h, byte[] buf, uint n, out uint written, IntPtr ov);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetNamedPipeClientProcessId(IntPtr h, out uint pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetNamedPipeServerProcessId(IntPtr h, out uint pid);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint rev, out IntPtr sd, IntPtr size);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint info, out IntPtr str, IntPtr len);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern uint GetSecurityInfo(IntPtr h, int type, uint info, IntPtr o, IntPtr g, IntPtr d, IntPtr s, out IntPtr sd);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr p);
    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool DuplicateTokenEx(IntPtr tok, uint access, IntPtr sa, int level, int type, out IntPtr dup);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool SetTokenInformation(IntPtr tok, int cls, IntPtr info, uint len);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool ConvertStringSidToSidW(string s, out IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern int GetLengthSid(IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool ImpersonateLoggedOnUser(IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool RevertToSelf();

    // mode: "duplex" | "outbound" | "inbound"
    public static IntPtr Server(string name, string mode, uint extraOpen, uint extraPipeMode, uint maxInst, string sddl, out int err) {
        uint open = mode == "outbound" ? PIPE_ACCESS_OUTBOUND : (mode == "inbound" ? PIPE_ACCESS_INBOUND : PIPE_ACCESS_DUPLEX);
        IntPtr saPtr = IntPtr.Zero, sd = IntPtr.Zero;
        if (sddl != null) {
            if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero)) { err = -Marshal.GetLastWin32Error(); return INVALID; }
            SA sa = new SA(); sa.nLength = Marshal.SizeOf(typeof(SA)); sa.sd = sd; sa.inherit = 0;
            saPtr = Marshal.AllocHGlobal(sa.nLength); Marshal.StructureToPtr(sa, saPtr, false);
        }
        IntPtr h = CreateNamedPipeW(name, open | extraOpen, extraPipeMode, maxInst, 4096, 4096, 0, saPtr);
        err = (h == INVALID) ? Marshal.GetLastWin32Error() : 0;
        if (saPtr != IntPtr.Zero) Marshal.FreeHGlobal(saPtr);
        if (sd != IntPtr.Zero) LocalFree(sd);
        return h;
    }
    public static bool Ok(IntPtr h) { return h != INVALID; }

    // access: "r" | "rw" | "w"
    public static IntPtr Client(string name, string access, out int err) {
        uint a = access == "r" ? GENERIC_READ : (access == "w" ? GENERIC_WRITE : (GENERIC_READ | GENERIC_WRITE));
        IntPtr h = CreateFileW(name, a, 0, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
        err = (h == INVALID) ? Marshal.GetLastWin32Error() : 0;
        return h;
    }

    public static string Sddl(IntPtr h) {
        IntPtr sd;
        uint r = GetSecurityInfo(h, 6 /*SE_KERNEL_OBJECT*/, 0x4 | 0x10 /*DACL|LABEL*/, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out sd);
        if (r != 0) return "GetSecurityInfo err " + r;
        IntPtr s;
        ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, 0x4 | 0x10, out s, IntPtr.Zero);
        string res = Marshal.PtrToStringUni(s);
        LocalFree(s); LocalFree(sd);
        return res;
    }

    public static long ClientPid(IntPtr serverHandle) {
        uint pid; if (!GetNamedPipeClientProcessId(serverHandle, out pid)) return -Marshal.GetLastWin32Error(); return pid;
    }
    public static long ServerPid(IntPtr clientHandle) {
        uint pid; if (!GetNamedPipeServerProcessId(clientHandle, out pid)) return -Marshal.GetLastWin32Error(); return pid;
    }

    // Open a client while impersonating a copy of our own token at the given integrity SID (Low = S-1-16-4096).
    public static IntPtr ClientAtIntegrity(string name, string access, string ilSid, out int err) {
        IntPtr tok, dup, sid;
        if (!OpenProcessToken(GetCurrentProcess(), 0x0002 | 0x0008 | 0x0004 | 0x0080 | 0x0001 /*DUP|QUERY|IMPERSONATE|ADJ_DEFAULT|ASSIGN*/, out tok)) { err = -1000 - Marshal.GetLastWin32Error(); return INVALID; }
        if (!DuplicateTokenEx(tok, 0x02000000 /*MAXIMUM_ALLOWED*/, IntPtr.Zero, 2 /*SecurityImpersonation*/, 2 /*TokenImpersonation*/, out dup)) { err = -2000 - Marshal.GetLastWin32Error(); CloseHandle(tok); return INVALID; }
        ConvertStringSidToSidW(ilSid, out sid);
        // TOKEN_MANDATORY_LABEL { SID_AND_ATTRIBUTES { PSID, DWORD } }
        int sz = IntPtr.Size * 2 + GetLengthSid(sid);
        IntPtr tml = Marshal.AllocHGlobal(sz);
        Marshal.WriteIntPtr(tml, 0, sid);
        Marshal.WriteInt32(tml, IntPtr.Size, 0x20 /*SE_GROUP_INTEGRITY*/);
        bool setOk = SetTokenInformation(dup, 25 /*TokenIntegrityLevel*/, tml, (uint)sz);
        int setErr = Marshal.GetLastWin32Error();
        Marshal.FreeHGlobal(tml); LocalFree(sid);
        if (!setOk) { err = -3000 - setErr; CloseHandle(dup); CloseHandle(tok); return INVALID; }
        IntPtr h = INVALID; err = 0;
        if (ImpersonateLoggedOnUser(dup)) {
            h = Client(name, access, out err);
            RevertToSelf();
        } else { err = -4000 - Marshal.GetLastWin32Error(); }
        CloseHandle(dup); CloseHandle(tok);
        return h;
    }

    // Write `total` bytes in 4 KiB chunks on a worker thread; report how many bytes were written within waitMs.
    public static string WriteUntilBlocked(IntPtr h, int total, int waitMs) {
        long written = 0; bool done = false; int lastErr = 0;
        Thread t = new Thread(delegate() {
            byte[] chunk = new byte[4096];
            for (int i = 0; i < chunk.Length; i++) chunk[i] = (byte)'x';
            while (Interlocked.Read(ref written) < total) {
                uint w;
                if (!WriteFile(h, chunk, (uint)chunk.Length, out w, IntPtr.Zero)) { lastErr = Marshal.GetLastWin32Error(); break; }
                Interlocked.Add(ref written, w);
            }
            done = true;
        });
        t.IsBackground = true;
        t.Start();
        t.Join(waitMs);
        return "written=" + Interlocked.Read(ref written) + " of " + total + " finished=" + done + " lastErr=" + lastErr;
    }
}
'@

$base = '\\.\pipe\sumun-net3-review-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$open = New-Object System.Collections.ArrayList
function Keep($h) { if ([P3]::Ok($h)) { [void]$open.Add($h) }; $h }
function Out($k, $v) { Write-Output ("{0} = {1}" -f $k, $v) }
$e = 0

try {
    # 1. default security descriptor (NULL security attributes)
    $n = "$base-1"
    $s = Keep ([P3]::Server($n, 'duplex', 0, 0, 255, $null, [ref]$e))
    Out '1.default_sd_create_err' $e
    Out '1.default_sd(DACL+label; own SID shown as OWN)' (([P3]::Sddl($s)) -replace [Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'OWN' -replace 'S-1-5-5-\d+-\d+', 'LOGON_SID')

    # 2. squatting: attacker first instance (permissive DACL, unlimited), then "service" with / without FIRST_PIPE_INSTANCE
    $n = "$base-2"
    $att = Keep ([P3]::Server($n, 'duplex', 0, 0, 255, 'D:(A;;GA;;;WD)', [ref]$e))
    Out '2.attacker_create_err' $e
    $svcFirst = Keep ([P3]::Server($n, 'outbound', [P3]::FIRST, 0, 255, 'D:P(A;;GA;;;SY)(A;;GR;;;BU)', [ref]$e))
    Out '2.service_with_FIRST_PIPE_INSTANCE_ok' ([P3]::Ok($svcFirst)); Out '2.service_with_FIRST_err' $e
    $svc = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, 'D:P(A;;GA;;;SY)(A;;GR;;;BU)', [ref]$e))
    Out '2.service_without_FIRST_ok' ([P3]::Ok($svc)); Out '2.service_without_FIRST_err' $e
    if ([P3]::Ok($svc)) { Out '2.service_instance_sd(what it actually got)' ([P3]::Sddl($svc)) }
    # NOTE (run 1): attacker duplex vs service outbound -> err 5 may be the access-mode mismatch, so 2c repeats with the same mode.
    $c = Keep ([P3]::Client($n, 'r', [ref]$e))
    Out '2.client_open_err' $e
    Out '2.client_landed_on_attacker(clientPid>0)' ([P3]::ClientPid($att))
    if ([P3]::Ok($svc)) { Out '2.client_landed_on_service(clientPid>0)' ([P3]::ClientPid($svc)) }

    # 2c. same open mode (outbound) for attacker and service: does the service get a second instance, whose SD, who gets the client?
    $n = "$base-2c"
    $attO = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, 'D:(A;;GA;;;WD)', [ref]$e))
    Out '2c.attacker_outbound_create_err' $e
    $svcF = Keep ([P3]::Server($n, 'outbound', [P3]::FIRST, 0, 255, 'D:P(A;;GA;;;SY)(A;;GR;;;BU)', [ref]$e))
    Out '2c.service_FIRST_ok' ([P3]::Ok($svcF)); Out '2c.service_FIRST_err' $e
    $svcO = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, 'D:P(A;;GA;;;SY)(A;;GR;;;BU)', [ref]$e))
    Out '2c.service_noFIRST_ok' ([P3]::Ok($svcO)); Out '2c.service_noFIRST_err' $e
    if ([P3]::Ok($svcO)) { Out '2c.service_instance_sd' ([P3]::Sddl($svcO)) }
    for ($k = 1; $k -le 3; $k++) {
        $ck = Keep ([P3]::Client($n, 'r', [ref]$e))
        Out "2c.client$k open_err" $e
    }
    Out '2c.attacker_instance_clientPid(>0 = connected)' ([P3]::ClientPid($attO))
    if ([P3]::Ok($svcO)) { Out '2c.service_instance_clientPid(>0 = connected)' ([P3]::ClientPid($svcO)) }

    # 2b. attacker maxInstances=1 -> service cannot even add an instance (DoS)
    $n = "$base-2b"
    $att1 = Keep ([P3]::Server($n, 'duplex', 0, 0, 1, 'D:(A;;GA;;;WD)', [ref]$e))
    $svc1 = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, $null, [ref]$e))
    Out '2b.service_when_attacker_max1_ok' ([P3]::Ok($svc1)); Out '2b.err' $e

    # 3. who can add instances to an existing pipe: DACL GR only vs GR+GW (owner = us)
    foreach ($case in @(@('3a', 'D:P(A;;GR;;;WD)'), @('3b', 'D:P(A;;GRGW;;;WD)'), @('3c', 'D:P(A;;GA;;;SY)(A;;GR;;;BU)'))) {
        $n = "$base-$($case[0])"
        $first = Keep ([P3]::Server($n, 'outbound', [P3]::FIRST, 0, 255, $case[1], [ref]$e))
        Out "$($case[0]).first_create_err($($case[1]))" $e
        $second = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, $null, [ref]$e))  # run 1 used 'duplex' (mode mismatch) -> changed to same mode
        Out "$($case[0]).second_instance_by_non_admin_ok" ([P3]::Ok($second)); Out "$($case[0]).second_err" $e
    }

    # 4. case-insensitive names
    $n = "$base-Case"
    $a = Keep ([P3]::Server($n, 'outbound', [P3]::FIRST, 0, 255, $null, [ref]$e))
    $b = Keep ([P3]::Server($n.ToLower(), 'outbound', [P3]::FIRST, 0, 255, $null, [ref]$e))
    Out '4.lowercase_name_FIRST_ok(false=same pipe)' ([P3]::Ok($b)); Out '4.err' $e
    $bs = Keep ([P3]::Server("$base-x\y\z", 'outbound', [P3]::FIRST, 0, 255, $null, [ref]$e))
    Out '4.backslash_in_name_ok' ([P3]::Ok($bs)); Out '4.backslash_err' $e

    # 5. low integrity client (impersonating Low IL copy of own token)
    foreach ($case in @(@('5a', $null), @('5b', 'D:(A;;GA;;;WD)'), @('5c', 'D:(A;;GA;;;WD)S:(ML;;NWNRNX;;;ME)'), @('5d', 'D:(A;;GA;;;WD)S:(ML;;NW;;;LW)'))) {
        foreach ($acc in @('r', 'rw')) {
            $n = "$base-$($case[0])-$acc"
            $srv = Keep ([P3]::Server($n, 'duplex', 0, 0, 255, $case[1], [ref]$e))
            if (-not [P3]::Ok($srv)) { Out "$($case[0]).server_err($($case[1]))" $e; continue }
            $lc = Keep ([P3]::ClientAtIntegrity($n, $acc, 'S-1-16-4096', [ref]$e))
            Out "$($case[0]).low_client_$acc ok (sd=$($case[1]))" ([P3]::Ok($lc)); Out "$($case[0]).low_client_$acc err" $e
        }
    }
    # positive premise: medium (own) client on 5c
    $n = "$base-5c-mid"
    $srv = Keep ([P3]::Server($n, 'duplex', 0, 0, 255, 'D:(A;;GA;;;WD)S:(ML;;NWNRNX;;;ME)', [ref]$e))
    $mc = Keep ([P3]::Client($n, 'r', [ref]$e))
    Out '5c.medium_client_r ok(premise)' ([P3]::Ok($mc))

    # 6. outbound-only pipe: can client open for write?
    $n = "$base-6"
    $srv = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, $null, [ref]$e))
    $cw = Keep ([P3]::Client($n, 'rw', [ref]$e))
    Out '6.outbound_pipe_client_rw_ok' ([P3]::Ok($cw)); Out '6.err' $e
    $srv2 = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, $null, [ref]$e))
    $cr = Keep ([P3]::Client($n, 'r', [ref]$e))
    Out '6.outbound_pipe_client_r_ok(premise)' ([P3]::Ok($cr))

    # 7. remote path via loopback SMB (same user): with and without PIPE_REJECT_REMOTE_CLIENTS
    foreach ($case in @(@('7a', 0), @('7b', [P3]::REJECT_REMOTE))) {
        foreach ($host_ in @('127.0.0.1', 'localhost')) {
            $leaf = "sumun-net3-review-r-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)
            $srv = Keep ([P3]::Server("\\.\pipe\$leaf", 'duplex', 0, $case[1], 255, $null, [ref]$e))
            $sw = [Diagnostics.Stopwatch]::StartNew()
            $rc = Keep ([P3]::Client("\\$host_\pipe\$leaf", 'r', [ref]$e))
            Out "$($case[0]).smb_$host_ open ok (rejectRemote=$($case[1]))" ([P3]::Ok($rc)); Out "$($case[0]).smb_$host_ err" $e
            Out "$($case[0]).smb_$host_ ms" $sw.ElapsedMilliseconds
            if ([P3]::Ok($rc)) {
                Out "$($case[0]).smb_$host_ clientPid_seen_by_server(own pid=$PID)" ([P3]::ClientPid($srv))
                Out "$($case[0]).smb_$host_ serverPid_seen_by_client" ([P3]::ServerPid($rc))
            }
        }
    }

    # 8. server write to a client that never reads (sync WriteFile, 4 KiB buffers)
    $n = "$base-8"
    $srv = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, $null, [ref]$e))
    $lazy = Keep ([P3]::Client($n, 'r', [ref]$e))
    Out '8.blocking_write_to_non_reading_client(2s)' ([P3]::WriteUntilBlocked($srv, 1048576, 2000))

    # 9. no listening instance between accept and re-create: client error code
    $n = "$base-9"
    $srv = Keep ([P3]::Server($n, 'outbound', 0, 0, 255, $null, [ref]$e))
    $c1 = Keep ([P3]::Client($n, 'r', [ref]$e))
    $c2 = Keep ([P3]::Client($n, 'r', [ref]$e))
    Out '9.second_client_when_only_instance_busy_err(231=PIPE_BUSY)' $e
    $gone = Keep ([P3]::Client("$base-never-created", 'r', [ref]$e))
    Out '9.client_to_nonexistent_name_err(2=FILE_NOT_FOUND)' $e
} finally {
    # reverse order: close clients before servers (case 8 has a write blocked on the server handle)
    for ($i = $open.Count - 1; $i -ge 0; $i--) { [void][P3]::CloseHandle($open[$i]) }
    $left = @([IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_ -like '*sumun-net3-review*' }).Count
    Out 'cleanup.remaining_review_pipes' $left
}
