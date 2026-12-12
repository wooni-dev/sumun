# [NET-5f] 검토자 실험(일반 권한, 읽기만 + HKCU 시험 키만 만들고 지움)
# - HKLM: 서비스 키 열거, Security 하위 키 열기 시도(읽기 비트만), 읽히면 SDDL·값(서비스 SD 원본)과 SCM SD 비교
# - HKCU: Software\sumun-net5f-review-<무작위> 아래에 "쓰기는 되는데 READ_CONTROL은 안 되는" 키, "DELETE 말고 아무것도 안 되는" 키,
#         링크 키를 만들고 열기 결과를 본 뒤 모두 지움
# 서비스 만들기·바꾸기·시작·멈춤 없음, HKLM 쓰기 없음, 바깥 연결 없음, 관리자 요청 없음
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

public static class N5F {
    public static readonly IntPtr HKLM = new IntPtr(unchecked((int)0x80000002));
    public static readonly IntPtr HKCU = new IntPtr(unchecked((int)0x80000001));
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegOpenKeyExW(IntPtr h, string sub, int opt, int sam, out IntPtr res);
    [DllImport("advapi32.dll")] public static extern int RegCloseKey(IntPtr h);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegEnumKeyExW(IntPtr h, int i, StringBuilder name, ref int len, IntPtr r, IntPtr c, IntPtr cl, out long ft);
    [DllImport("advapi32.dll")] public static extern int RegGetKeySecurity(IntPtr h, int info, byte[] sd, ref int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegQueryValueExW(IntPtr h, string name, IntPtr r, out int type, byte[] data, ref int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegSetValueExW(IntPtr h, string name, int r, int type, byte[] data, int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegCreateKeyExW(IntPtr h, string sub, int r, IntPtr cls, int opt, int sam, IntPtr sa, out IntPtr res, out int disp);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegDeleteKeyW(IntPtr h, string sub);
    [DllImport("ntdll.dll")] public static extern int NtDeleteKey(IntPtr h);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(byte[] sd, int rev, int info, out IntPtr s, out int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, int rev, out IntPtr sd, out int len);
    [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr OpenSCManagerW(string m, string db, int acc);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr OpenServiceW(IntPtr scm, string name, int acc);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool QueryServiceObjectSecurity(IntPtr h, int info, byte[] sd, int cap, out int need);
    [DllImport("advapi32.dll")] public static extern bool CloseServiceHandle(IntPtr h);

    [StructLayout(LayoutKind.Sequential)] public struct SA { public int n; public IntPtr sd; public int inh; }

    public static string SdText(byte[] sd, int info) {
        IntPtr p; int l;
        if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, info, out p, out l)) return "conv_fail=" + Marshal.GetLastWin32Error();
        string s = Marshal.PtrToStringUni(p); LocalFree(p); return s;
    }
    public static string KeySddl(IntPtr k, int info) {
        int len = 0; RegGetKeySecurity(k, info, null, ref len);
        if (len <= 0 || len > 65536) return "len=" + len;
        byte[] b = new byte[len]; int r = RegGetKeySecurity(k, info, b, ref len);
        if (r != 0) return "rgks=" + r; return SdText(b, info);
    }
    public static int TryOpen(IntPtr root, string path, int opt, int sam) {
        IntPtr h; int r = RegOpenKeyExW(root, path, opt, sam, out h);
        if (r == 0) RegCloseKey(h); return r;
    }
    public static string ServiceSid(string name) {
        byte[] d = new SHA1Managed().ComputeHash(Encoding.Unicode.GetBytes(name.ToUpperInvariant()));
        var sb = new StringBuilder("S-1-5-80");
        for (int i = 0; i < 5; i++) sb.Append("-").Append(BitConverter.ToUInt32(d, i * 4));
        return sb.ToString();
    }
    public static string ScmSddl(IntPtr scm, string name, int info) {
        IntPtr h = OpenServiceW(scm, name, 0x20000);
        if (h == IntPtr.Zero) return "open=" + Marshal.GetLastWin32Error();
        try {
            int need; byte[] b = new byte[8192];
            if (!QueryServiceObjectSecurity(h, info, b, b.Length, out need)) return "q=" + Marshal.GetLastWin32Error();
            return SdText(b, info);
        } finally { CloseServiceHandle(h); }
    }
    // 서비스 키 아래 하위 키 이름(열거) 중 Security가 있나, 그 마지막 쓰기 시각
    public static string EnumSecurity(IntPtr svcKey, out long ft) {
        ft = 0;
        for (int i = 0; i < 4096; i++) {
            var sb = new StringBuilder(512); int len = 512; long t;
            int r = RegEnumKeyExW(svcKey, i, sb, ref len, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out t);
            if (r == 259) return null; if (r != 0) return "enum_err=" + r;
            if (string.Equals(sb.ToString(), "Security", StringComparison.OrdinalIgnoreCase)) { ft = t; return sb.ToString(); }
        }
        return null;
    }

    public static void Scan(List<string> o) {
        IntPtr svcs;
        int r = RegOpenKeyExW(HKLM, @"SYSTEM\CurrentControlSet\Services", 0, 0x20019, out svcs);
        if (r != 0) { o.Add("A.open_services=" + r); return; }
        IntPtr scm = OpenSCManagerW(null, null, 1);
        o.Add("A.scm=" + (scm == IntPtr.Zero ? "fail" : "ok"));
        o.Add("A.sid_selfcheck sumun-collector=" + ServiceSid("sumun-collector"));
        var names = new List<string>();
        for (int i = 0; ; i++) {
            var sb = new StringBuilder(512); int len = 512; long t;
            int e = RegEnumKeyExW(svcs, i, sb, ref len, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out t);
            if (e != 0) break; names.Add(sb.ToString());
        }
        int keys = names.Count, enumFail = 0, sec = 0, secRc = 0, secRcFail = 0, secQv = 0, valEq = 0, valNe = 0, valNoScm = 0, ownSidRead = 0, protSyBa = 0;
        var rcFailCodes = new Dictionary<string, int>(); var shapes = new Dictionary<string, int>(); var deniedCombos = new Dictionary<string, int>();
        var deniedNames = new List<string>(); var neList = new List<string>();
        foreach (var n in names) {
            IntPtr k; int e = RegOpenKeyExW(svcs, n, 0, 0x8, out k);
            if (e != 0) { enumFail++; continue; }
            long ft; string s = EnumSecurity(k, out ft); RegCloseKey(k);
            if (s == null) continue; if (s.StartsWith("enum_err")) { enumFail++; continue; }
            sec++;
            string p = n + @"\Security";
            IntPtr h; int rc = RegOpenKeyExW(svcs, p, 0, 0x20000, out h);
            if (rc == 0) {
                secRc++;
                string sd = KeySddl(h, 0x5); RegCloseKey(h);
                string own = ServiceSid(n);
                if (sd.Contains(own)) ownSidRead++;
                string shape = sd.Replace(own, "<own>");
                if (shape == "O:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)" ) protSyBa++;
                if (shape.Length > 160) shape = shape.Substring(0, 160) + "...";
                shapes[shape] = shapes.ContainsKey(shape) ? shapes[shape] + 1 : 1;
            } else {
                secRcFail++;
                string c = rc.ToString(); rcFailCodes[c] = rcFailCodes.ContainsKey(c) ? rcFailCodes[c] + 1 : 1;
                string combo = "qv=" + TryOpen(svcs, p, 0, 0x1) + " zero=" + TryOpen(svcs, p, 0, 0) + " max=" + TryOpen(svcs, p, 0, 0x2000000) + " enum=" + TryOpen(svcs, p, 0, 0x8)
                    + " scm_rc=" + (scm == IntPtr.Zero ? "x" : (ScmSddl(scm, n, 0x5).StartsWith("O:") ? "ok" : "fail"));
                deniedCombos[combo] = deniedCombos.ContainsKey(combo) ? deniedCombos[combo] + 1 : 1;
                if (deniedNames.Count < 40) deniedNames.Add(n + "@" + DateTime.FromFileTimeUtc(ft).ToString("yyyy-MM-dd"));
            }
            // 값(서비스 SD 원본) 읽기 시도와 SCM SD 비교
            IntPtr hq; int rq = RegOpenKeyExW(svcs, p, 0, 0x1, out hq);
            if (rq == 0) {
                secQv++;
                int ty; int len = 0; RegQueryValueExW(hq, "Security", IntPtr.Zero, out ty, null, ref len);
                if (len > 0 && len < 65536) {
                    byte[] b = new byte[len];
                    if (RegQueryValueExW(hq, "Security", IntPtr.Zero, out ty, b, ref len) == 0) {
                        string reg = SdText(b, 0x5);
                        string live = scm == IntPtr.Zero ? "x" : ScmSddl(scm, n, 0x5);
                        if (!live.StartsWith("O:")) valNoScm++;
                        else if (reg == live) valEq++;
                        else { valNe++; if (neList.Count < 8) neList.Add(n + " reg=" + reg + " || scm=" + live); }
                    }
                }
                RegCloseKey(hq);
            }
        }
        o.Add(string.Format("A.scan keys={0} enum_fail={1} security_exists={2} rc_ok={3} rc_fail={4} qv_ok={5} own_sid_in_dacl={6} protected_SY_BA_only(readable)={7}", keys, enumFail, sec, secRc, secRcFail, secQv, ownSidRead, protSyBa));
        foreach (var kv in rcFailCodes) o.Add("A.rc_fail_code " + kv.Key + " x" + kv.Value);
        foreach (var kv in deniedCombos) o.Add("A.denied_combo " + kv.Key + " x" + kv.Value);
        o.Add("A.denied_names " + string.Join(" ", deniedNames));
        var sorted = new List<KeyValuePair<string, int>>(shapes); sorted.Sort((a, b) => b.Value.CompareTo(a.Value));
        for (int i = 0; i < Math.Min(8, sorted.Count); i++) o.Add("A.readable_shape x" + sorted[i].Value + " " + sorted[i].Key);
        o.Add(string.Format("A.value_vs_scm equal={0} differ={1} scm_unreadable={2}", valEq, valNe, valNoScm));
        foreach (var s in neList) o.Add("A.value_differs " + s);
        // sumun-collector가 지금 있으면(설치 상태) 그 키들의 일반 권한 결과
        string b0 = @"sumun-collector";
        o.Add("A.sumun service_key rc=" + TryOpen(svcs, b0, 0, 0x20000) + " security rc=" + TryOpen(svcs, b0 + @"\Security", 0, 0x20000) + " qv=" + TryOpen(svcs, b0 + @"\Security", 0, 0x1) + " params rc=" + TryOpen(svcs, b0 + @"\Parameters", 0, 0x20000));
        if (scm != IntPtr.Zero) { o.Add("A.sumun scm_sd=" + ScmSddl(scm, b0, 0x5)); CloseServiceHandle(scm); }
        RegCloseKey(svcs);
    }

    static int Create(IntPtr parent, string name, string sddl, int opt, int sam, out IntPtr h) {
        h = IntPtr.Zero; IntPtr sd = IntPtr.Zero; int l;
        IntPtr pa = IntPtr.Zero;
        try {
            if (sddl != null) {
                if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out l)) return -Marshal.GetLastWin32Error();
                var sa = new SA { n = Marshal.SizeOf(typeof(SA)), sd = sd, inh = 0 };
                pa = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SA))); Marshal.StructureToPtr(sa, pa, false);
            }
            int disp; return RegCreateKeyExW(parent, name, 0, IntPtr.Zero, opt, sam, pa, out h, out disp);
        } finally { if (pa != IntPtr.Zero) Marshal.FreeHGlobal(pa); if (sd != IntPtr.Zero) LocalFree(sd); }
    }
    static string Bits(IntPtr root, string path, int opt) {
        int[] bits = { 0x1, 0x2, 0x4, 0x8, 0x10, 0x20, 0x10000, 0x20000, 0x40000, 0x80000 };
        string[] nm = { "QV", "SV", "CS", "EN", "NO", "CL", "DE", "RC", "WD", "WO" };
        var sb = new StringBuilder();
        for (int i = 0; i < bits.Length; i++) sb.Append(nm[i]).Append("=").Append(TryOpen(root, path, opt, bits[i])).Append(" ");
        return sb.ToString().Trim();
    }

    public static void RunHkcu(List<string> o, string me, string tag) {
        string basePath = @"Software\sumun-net5f-review-" + tag;
        IntPtr b; int r = Create(HKCU, basePath, null, 0, 0x2001F, out b);
        o.Add("B.base create=" + r); if (r != 0) return;
        RegCloseKey(b);
        // B1: 값 쓰기는 되고 READ_CONTROL은 안 됨(OW ACE가 주인의 숨은 RC·WD를 없앰, 지우기용 DELETE만 남김)
        string[][] cases = {
            new[] { "wdc", "O:" + me + "D:P(A;;SD;;;OW)(A;;DC;;;" + me + ")" },
            new[] { "opaque", "O:" + me + "D:P(A;;SD;;;OW)" },
            new[] { "lc_only", "O:" + me + "D:P(A;;SD;;;OW)(A;;LC;;;" + me + ")" },
            new[] { "readable", "O:" + me + "D:P(A;;KA;;;" + me + ")" },
        };
        foreach (var c in cases) {
            IntPtr h; int cr = Create(HKCU, basePath + @"\" + c[0], c[1], 0, 0x10000, out h);
            if (cr == 0) RegCloseKey(h);
            string p = basePath + @"\" + c[0];
            o.Add("B.case[" + c[0] + "] create=" + cr + " | " + Bits(HKCU, p, 0) + " | zero=" + TryOpen(HKCU, p, 0, 0) + " max=" + TryOpen(HKCU, p, 0, 0x2000000));
        }
        // B2: 링크 키 Security → readable(대상). 따라 열면 대상의 SD를, OPEN_LINK로 열면 링크 자신의 SD를 봄
        string sid = me;
        IntPtr lk; int lr = Create(HKCU, basePath + @"\Security", "O:" + me + "D:P(A;;KA;;;" + me + ")(A;;KR;;;WD)", 0x2 /*CREATE_LINK*/, 0x2 | 0x10000, out lk);
        o.Add("B.link create=" + lr);
        if (lr == 0) {
            string target = @"\REGISTRY\USER\" + sid + @"\" + basePath + @"\readable";
            byte[] tb = Encoding.Unicode.GetBytes(target);
            int sv = RegSetValueExW(lk, "SymbolicLinkValue", 0, 6 /*REG_LINK*/, tb, tb.Length);
            RegCloseKey(lk);
            o.Add("B.link set=" + sv);
            IntPtr f; int fr = RegOpenKeyExW(HKCU, basePath + @"\Security", 0, 0x20001, out f);
            string fv = ""; if (fr == 0) { int fty; int fl = 0; fv = " has_link_value=" + (RegQueryValueExW(f, "SymbolicLinkValue", IntPtr.Zero, out fty, null, ref fl) == 0); }
            o.Add("B.link follow_open=" + fr + (fr == 0 ? " sddl=" + KeySddl(f, 0x5).Replace(me, "ME") + fv : "")); if (fr == 0) RegCloseKey(f);
            IntPtr nf; int nr = RegOpenKeyExW(HKCU, basePath + @"\Security", 0x8 /*OPEN_LINK*/, 0x20000 | 0x1, out nf);
            if (nr == 0) {
                int ty; int len = 0; RegQueryValueExW(nf, "SymbolicLinkValue", IntPtr.Zero, out ty, null, ref len);
                o.Add("B.link openlink_open=0 sddl=" + KeySddl(nf, 0x5).Replace(me, "ME") + " link_value_type=" + ty + " len=" + len);
                RegCloseKey(nf);
            } else o.Add("B.link openlink_open=" + nr);
            // 열거에서는 보통 하위 키 이름과 같이 보임
            IntPtr bb; RegOpenKeyExW(HKCU, basePath, 0, 0x8, out bb); long ft; o.Add("B.link enum_sees=" + EnumSecurity(bb, out ft)); RegCloseKey(bb);
            IntPtr d; int dr = RegOpenKeyExW(HKCU, basePath + @"\Security", 0x8, 0x10000, out d);
            o.Add("B.link delete_open=" + dr + (dr == 0 ? " ntdelete=0x" + NtDeleteKey(d).ToString("X") : "")); if (dr == 0) RegCloseKey(d);
        }
        // 정리
        foreach (var c in new[] { "wdc", "opaque", "lc_only", "readable" }) o.Add("B.delete[" + c + "]=" + RegDeleteKeyW(HKCU, basePath + @"\" + c));
        o.Add("B.delete[base]=" + RegDeleteKeyW(HKCU, basePath));
        o.Add("B.base_open_after=" + TryOpen(HKCU, basePath, 0, 0x20019));
    }
}
'@
Add-Type -TypeDefinition $src -Language CSharp
$out = New-Object 'System.Collections.Generic.List[string]'
$id = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$il = (& "$env:SystemRoot\System32\whoami.exe" /groups | Select-String 'Mandatory Label').ToString().Trim() -replace '\s{2,}.*', ''
$out.Add("0.integrity = $il")
[N5F]::Scan($out)
$tag = -join ((1..8) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
[N5F]::RunHkcu($out, $id.User.Value, $tag)
$out | ForEach-Object { $_.Replace($id.User.Value, 'ME') }
