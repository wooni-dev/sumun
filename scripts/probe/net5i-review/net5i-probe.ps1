# [NET-5i] 검토자 실험(일반 권한. HKLM은 열기 시도만, HKCU 시험 키만 만들고 지움)
# - C1: Security 이름 키를 SCM 꼴 SD(BA 자리 = ME)로 만들고 도우미 ParamsKey::sddl과 같은 읽기(OPEN_LINK, 주인|그룹|DACL)로 본 글자
# - C2: 읽기 제어 없는 키(OW ACE)를 READ_CONTROL로 열기(따라감·OPEN_LINK) 오류 번호
# - C3: 대상이 없는 링크 키 Security — 따라가는 열기와 OPEN_LINK 열기 결과
# - C4: 열린 핸들이 있는 채로 지운 키 — 경로 다시 열기·옛 핸들 SD 읽기 오류 번호
# - C5: 조건 ACE에 ASCII 밖 글자가 든 SD를 걸고 다시 읽은 글자
# - C6: ACE 840개(긴 SID) DACL — 이진 SD 크기와 SDDL 글자 수
# - C7: HKLM sumun-collector 키 열기 시도
# 서비스 만들기·바꾸기 없음, HKLM 쓰기 없음, 바깥 연결 없음, 관리자 요청 없음
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class N5I {
    public static readonly IntPtr HKLM = new IntPtr(unchecked((int)0x80000002));
    public static readonly IntPtr HKCU = new IntPtr(unchecked((int)0x80000001));
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegOpenKeyExW(IntPtr h, string sub, int opt, int sam, out IntPtr res);
    [DllImport("advapi32.dll")] public static extern int RegCloseKey(IntPtr h);
    [DllImport("advapi32.dll")] public static extern int RegGetKeySecurity(IntPtr h, int info, byte[] sd, ref int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegQueryValueExW(IntPtr h, string name, IntPtr r, out int type, byte[] data, ref int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegSetValueExW(IntPtr h, string name, int r, int type, byte[] data, int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegCreateKeyExW(IntPtr h, string sub, int r, IntPtr cls, int opt, int sam, IntPtr sa, out IntPtr res, out int disp);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegDeleteKeyW(IntPtr h, string sub);
    [DllImport("ntdll.dll")] public static extern int NtDeleteKey(IntPtr h);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(byte[] sd, int rev, int info, out IntPtr s, out int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, int rev, out IntPtr sd, out int len);
    [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr p);
    [StructLayout(LayoutKind.Sequential)] public struct SA { public int n; public IntPtr sd; public int inh; }
    const int OPEN_LINK = 0x8, RC = 0x20000, PARTS = 0x7;

    static string SdText(byte[] sd, int info) {
        IntPtr p; int l;
        if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, info, out p, out l)) return "conv_fail=" + Marshal.GetLastWin32Error();
        string s = Marshal.PtrToStringUni(p); LocalFree(p); return s;
    }
    // 도우미 ParamsKey::sddl과 같은 꼴: 버퍼 4096부터, 122면 다시
    static string KeySddl(IntPtr k, out int binLen) {
        int len = 4096; binLen = 0;
        for (int i = 0; i < 3; i++) {
            byte[] b = new byte[len]; int r = RegGetKeySecurity(k, PARTS, b, ref len);
            if (r == 0) { binLen = len; return SdText(b, PARTS); }
            if (r != 122) return "rgks=" + r;
        }
        return "rgks=122x3";
    }
    static int Create(IntPtr parent, string name, string sddl, int opt, int sam, out IntPtr h) {
        h = IntPtr.Zero; IntPtr sd = IntPtr.Zero; int l; IntPtr pa = IntPtr.Zero;
        try {
            if (sddl != null) {
                if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out l)) return -Marshal.GetLastWin32Error();
                var sa = new SA { n = Marshal.SizeOf(typeof(SA)), sd = sd, inh = 0 };
                pa = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SA))); Marshal.StructureToPtr(sa, pa, false);
            }
            int disp; return RegCreateKeyExW(parent, name, 0, IntPtr.Zero, opt, sam, pa, out h, out disp);
        } finally { if (pa != IntPtr.Zero) Marshal.FreeHGlobal(pa); if (sd != IntPtr.Zero) LocalFree(sd); }
    }
    static string ReadAt(string path, int opt) {
        IntPtr k; int r = RegOpenKeyExW(HKCU, path, opt, RC, out k);
        if (r != 0) return "open=" + r;
        int bl; string s = KeySddl(k, out bl); RegCloseKey(k); return "open=0 bin=" + bl + " sddl=" + s;
    }
    static bool NonAscii(string s) { foreach (char c in s) if (c > 0x7e || c < 0x20) return true; return false; }

    public static void Run(List<string> o, string me, string tag) {
        string bp = @"Software\sumun-net5i-review-" + tag;
        IntPtr b; int r = Create(HKCU, bp, null, 0, 0x2001F, out b);
        o.Add("0.base create=" + r); if (r != 0) return; RegCloseKey(b);
        IntPtr h;
        // C1
        r = Create(HKCU, bp + @"\c1\Security", null, 0, 0x2001F, out h); // 먼저 부모 c1을 상속 그대로
        if (r == 0) RegCloseKey(h);
        RegDeleteKeyW(HKCU, bp + @"\c1\Security");
        r = Create(HKCU, bp + @"\c1\Security", "O:" + me + "G:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;" + me + ")", 0, 0x10000, out h);
        o.Add("C1.create=" + r); if (r == 0) RegCloseKey(h);
        o.Add("C1.read_openlink " + ReadAt(bp + @"\c1\Security", OPEN_LINK));
        o.Add("C1.read_follow   " + ReadAt(bp + @"\c1\Security", 0));
        // C2
        r = Create(HKCU, bp + @"\c2", "O:" + me + "D:P(A;;SD;;;OW)", 0, 0x10000, out h);
        o.Add("C2.create=" + r); if (r == 0) RegCloseKey(h);
        o.Add("C2.rc_openlink " + ReadAt(bp + @"\c2", OPEN_LINK) + " | rc_follow " + ReadAt(bp + @"\c2", 0));
        // C3: 대상 없는 링크
        r = Create(HKCU, bp + @"\c3", null, 0, 0x2001F, out h); if (r == 0) RegCloseKey(h);
        IntPtr lk; r = Create(HKCU, bp + @"\c3\Security", "O:" + me + "G:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;" + me + ")", 0x2, 0x2 | 0x10000, out lk);
        o.Add("C3.link create=" + r);
        if (r == 0) {
            byte[] tb = Encoding.Unicode.GetBytes(@"\REGISTRY\USER\" + me + @"\" + bp + @"\nothere");
            o.Add("C3.link set=" + RegSetValueExW(lk, "SymbolicLinkValue", 0, 6, tb, tb.Length)); RegCloseKey(lk);
            o.Add("C3.follow  " + ReadAt(bp + @"\c3\Security", 0));
            o.Add("C3.openlink " + ReadAt(bp + @"\c3\Security", OPEN_LINK));
            IntPtr q; int qr = RegOpenKeyExW(HKCU, bp + @"\c3\Security", OPEN_LINK, 0x1, out q);
            if (qr == 0) { int ty; int len = 0; int vr = RegQueryValueExW(q, "SymbolicLinkValue", IntPtr.Zero, out ty, null, ref len); int sv = 0; int sr = RegQueryValueExW(q, "Security", IntPtr.Zero, out sv, null, ref len); o.Add("C3.openlink_values link_q=" + vr + " type=" + ty + " security_value_q=" + sr); RegCloseKey(q); }
        }
        // C4: 열린 핸들 + 지움
        r = Create(HKCU, bp + @"\c4", null, 0, 0x2001F, out h);
        if (r == 0) {
            int dr = RegDeleteKeyW(HKCU, bp + @"\c4");
            int bl; string s = KeySddl(h, out bl);
            o.Add("C4.delete=" + dr + " reopen " + ReadAt(bp + @"\c4", 0) + " | old_handle_sd=" + s);
            RegCloseKey(h);
        }
        // C5: 조건 ACE + ASCII 밖 글자
        r = Create(HKCU, bp + @"\c5", "O:" + me + "D:P(A;;KA;;;" + me + ")(XA;;KR;;;WD;(@User.x == \"한\"))", 0, 0x10000, out h);
        o.Add("C5.create=" + r); if (r == 0) RegCloseKey(h);
        if (r == 0) { string t = ReadAt(bp + @"\c5", 0); o.Add("C5.read non_ascii=" + NonAscii(t) + " " + t); }
        // C6: 큰 DACL
        var sb = new StringBuilder("O:" + me + "D:P(A;;KA;;;" + me + ")");
        for (int i = 0; i < 839; i++) { sb.Append("(A;;KR;;;S-1-5-21"); for (int j = 0; j < 13; j++) sb.Append("-4294967295"); sb.Append("-").Append(i).Append(")"); }
        r = Create(HKCU, bp + @"\c6", sb.ToString(), 0, 0x10000, out h);
        o.Add("C6.create=" + r + " input_len=" + sb.Length); if (r == 0) RegCloseKey(h);
        if (r == 0) { string t = ReadAt(bp + @"\c6", 0); int at = t.IndexOf(" sddl="); o.Add("C6.read " + t.Substring(0, at) + " sddl_len=" + (t.Length - at - 6)); }
        // C7
        IntPtr hk; int hr = RegOpenKeyExW(HKLM, @"SYSTEM\CurrentControlSet\Services\sumun-collector", 0, RC, out hk); if (hr == 0) RegCloseKey(hk);
        IntPtr hs; int sr2 = RegOpenKeyExW(HKLM, @"SYSTEM\CurrentControlSet\Services\sumun-collector\Security", 0, RC, out hs); if (sr2 == 0) RegCloseKey(hs);
        o.Add("C7.hklm service_key=" + hr + " security=" + sr2);
        // 정리
        IntPtr d; int dl = RegOpenKeyExW(HKCU, bp + @"\c3\Security", OPEN_LINK, 0x10000, out d);
        o.Add("9.link delete_open=" + dl + (dl == 0 ? " ntdelete=0x" + NtDeleteKey(d).ToString("X") : "")); if (dl == 0) RegCloseKey(d);
        foreach (var p in new[] { @"c1\Security", "c1", "c2", "c3", "c5", "c6" }) o.Add("9.delete[" + p + "]=" + RegDeleteKeyW(HKCU, bp + @"\" + p));
        o.Add("9.delete[base]=" + RegDeleteKeyW(HKCU, bp));
        IntPtr x; int xr = RegOpenKeyExW(HKCU, bp, 0, 0x20019, out x); if (xr == 0) RegCloseKey(x);
        o.Add("9.base_open_after=" + xr);
    }
}
'@
Add-Type -TypeDefinition $src -Language CSharp
$out = New-Object 'System.Collections.Generic.List[string]'
$id = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$il = (& "$env:SystemRoot\System32\whoami.exe" /groups | Select-String 'Mandatory Label').ToString().Trim() -replace '\s{2,}.*', ''
$out.Add("0.integrity = $il")
$tag = -join ((1..8) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
$out.Add("0.tag = $tag")
[N5I]::Run($out, $id.User.Value, $tag)
$out | ForEach-Object { $_.Replace($id.User.Value, 'ME') }
