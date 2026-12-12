# [NET-5g] 검토자 실험(일반 권한). HKLM·SCM·이벤트 로그는 읽기만, 바꾸는 곳은 HKCU\Software\sumun-net5g-review-<무작위 8자> 아래뿐(끝에 모두 지움)
# 질문: 등록 도우미의 두 길 — 새 설치 `ParamsKey::create`(RegCreateKeyExW + 보안 속성)와 업데이트 `ParamsKey::set_sd`(SetSecurityInfo,
#       OWNER|GROUP|DACL|PROTECTED_DACL) — 이 같은 SDDL을 주었을 때 다시 읽은 글자(RegGetKeySecurity → SDDL, 주인·그룹·DACL)가 같은가.
#       비교 기준은 도우미의 `sddl_form`(SDDL → SD → SDDL 왕복)과 같은 꼴.
# 시험 키 SD는 도우미의 Parameters SD에서 BA 자리를 이 사용자 SID(ME)로 바꾼 것(주인 BA는 일반 권한으로 못 거니 주인도 ME).
# OWNER RIGHTS ACE 없음 — 주인 ME가 KA를 가져 언제나 지울 수 있음. 서비스 만들기·바꾸기 없음, 바깥 연결 없음, 관리자 요청 없음.
$ErrorActionPreference = 'Stop'
$src = @'
using System;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

public static class N5GProbe {
    public static readonly IntPtr HKCU_ROOT = new IntPtr(unchecked((int)0x80000001));
    public static readonly IntPtr HKLM_ROOT = new IntPtr(unchecked((int)0x80000002));
    const int OWNER = 1, GROUP = 2, DACL = 4, PROT_DACL = unchecked((int)0x80000000), UNPROT_DACL = 0x20000000;
    const int READ_CONTROL = 0x20000, WRITE_DAC = 0x40000, WRITE_OWNER = 0x80000, KEY_ALL = 0xF003F, KEY_READ = 0x20019;
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegOpenKeyExW(IntPtr h, string sub, int opt, int sam, out IntPtr res);
    [DllImport("advapi32.dll")] static extern int RegCloseKey(IntPtr h);
    [DllImport("advapi32.dll")] static extern int RegGetKeySecurity(IntPtr h, int info, byte[] sd, ref int len);
    [DllImport("advapi32.dll")] static extern int RegSetKeySecurity(IntPtr h, int info, IntPtr sd);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegCreateKeyExW(IntPtr h, string sub, int r, IntPtr cls, int opt, int sam, ref SA sa, out IntPtr res, out int disp);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "RegCreateKeyExW")] static extern int RegCreateKeyExNoSa(IntPtr h, string sub, int r, IntPtr cls, int opt, int sam, IntPtr sa, out IntPtr res, out int disp);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegDeleteTreeW(IntPtr h, string sub);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegDeleteKeyW(IntPtr h, string sub);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int RegSetValueExW(IntPtr h, string name, int r, int type, byte[] data, int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(byte[] sd, int rev, int info, out IntPtr s, out int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "ConvertSecurityDescriptorToStringSecurityDescriptorW")] static extern bool SdToStrPtr(IntPtr sd, int rev, int info, out IntPtr s, out int len);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, int rev, out IntPtr sd, out int len);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorOwner(IntPtr sd, out IntPtr o, out int d);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorGroup(IntPtr sd, out IntPtr g, out int d);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorDacl(IntPtr sd, out int present, out IntPtr dacl, out int d);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorControl(IntPtr sd, out short c, out int rev);
    [DllImport("advapi32.dll")] static extern int SetSecurityInfo(IntPtr h, int type, int info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
    [StructLayout(LayoutKind.Sequential)] public struct SA { public int n; public IntPtr sd; public int inh; }

    public static string Me() { return WindowsIdentity.GetCurrent().User.Value; }

    static IntPtr Parse(string sddl) {
        IntPtr sd; int l;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out l)) throw new Exception("parse " + Marshal.GetLastWin32Error());
        return sd;
    }

    // 도우미 sddl_form과 같은 왕복
    public static string Form(string sddl) {
        IntPtr sd = Parse(sddl); IntPtr p; int l;
        try {
            if (!SdToStrPtr(sd, 1, OWNER | GROUP | DACL, out p, out l)) return "form_fail=" + Marshal.GetLastWin32Error();
            string s = Marshal.PtrToStringUni(p); LocalFree(p); return s;
        } finally { LocalFree(sd); }
    }

    // 도우미 ParamsKey::sddl과 같은 읽기(주인·그룹·DACL, RegGetKeySecurity)
    public static string Read(string path) {
        IntPtr k; int r = RegOpenKeyExW(HKCU_ROOT, path, 0, READ_CONTROL, out k);
        if (r != 0) return "open=" + r;
        try {
            int len = 4096; byte[] buf = new byte[len];
            r = RegGetKeySecurity(k, OWNER | GROUP | DACL, buf, ref len);
            if (r != 0) return "getsec=" + r;
            IntPtr p; int l;
            if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(buf, 1, OWNER | GROUP | DACL, out p, out l)) return "conv=" + Marshal.GetLastWin32Error();
            string s = Marshal.PtrToStringUni(p); LocalFree(p); return s;
        } finally { RegCloseKey(k); }
    }

    // 새 설치 길: 보안 속성을 주며 만들기(도우미 ParamsKey::create)
    public static string CreateWith(string path, string sddl) {
        IntPtr sd = Parse(sddl);
        try {
            SA sa = new SA { n = Marshal.SizeOf(typeof(SA)), sd = sd, inh = 0 };
            IntPtr k; int disp;
            int r = RegCreateKeyExW(HKCU_ROOT, path, 0, IntPtr.Zero, 0, 1, ref sa, out k, out disp);
            if (r == 0) RegCloseKey(k);
            return "create=" + r + " disp=" + disp;
        } finally { LocalFree(sd); }
    }

    // 상속 그대로 만들기(옛 판·손 편집이 남긴 키 흉내)
    public static string CreatePlain(string path) {
        IntPtr k; int disp;
        int r = RegCreateKeyExNoSa(HKCU_ROOT, path, 0, IntPtr.Zero, 0, 1, IntPtr.Zero, out k, out disp);
        if (r == 0) RegCloseKey(k);
        return "create=" + r + " disp=" + disp;
    }

    // 업데이트 길: 도우미 ParamsKey::set_sd와 같은 정보 비트로 SetSecurityInfo(SE_REGISTRY_KEY = 4)
    public static string SetInfo(string path, string sddl, bool protectFlag) {
        IntPtr sd = Parse(sddl);
        try {
            IntPtr o, g, d; int x, present; short c; int rev;
            GetSecurityDescriptorOwner(sd, out o, out x); GetSecurityDescriptorGroup(sd, out g, out x);
            GetSecurityDescriptorDacl(sd, out present, out d, out x); GetSecurityDescriptorControl(sd, out c, out rev);
            int info = DACL; int acc = WRITE_DAC | READ_CONTROL;
            if (o != IntPtr.Zero) { info |= OWNER; acc |= WRITE_OWNER; }
            if (g != IntPtr.Zero) { info |= GROUP; acc |= WRITE_OWNER; }
            if (protectFlag && (c & 0x1000) != 0) info |= PROT_DACL;
            IntPtr k; int r = RegOpenKeyExW(HKCU_ROOT, path, 8 /* OPEN_LINK */, acc, out k);
            if (r != 0) return "open=" + r;
            try { return "setinfo=" + SetSecurityInfo(k, 4, info, o, g, d, IntPtr.Zero) + " ctl=0x" + ((int)c & 0xffff).ToString("x4"); }
            finally { RegCloseKey(k); }
        } finally { LocalFree(sd); }
    }

    // 비교용 다른 길: RegSetKeySecurity(주인·그룹·DACL, SD 제어 비트 그대로)
    public static string SetRaw(string path, string sddl) {
        IntPtr sd = Parse(sddl);
        try {
            IntPtr k; int r = RegOpenKeyExW(HKCU_ROOT, path, 8, WRITE_DAC | WRITE_OWNER | READ_CONTROL, out k);
            if (r != 0) return "open=" + r;
            try { return "regsetsec=" + RegSetKeySecurity(k, OWNER | GROUP | DACL, sd); }
            finally { RegCloseKey(k); }
        } finally { LocalFree(sd); }
    }

    public static string AddValue(string path, string name) {
        IntPtr k; int r = RegOpenKeyExW(HKCU_ROOT, path, 0, 2, out k);
        if (r != 0) return "open=" + r;
        try { byte[] b = new byte[] { 1, 0, 0, 0 }; return "setval=" + RegSetValueExW(k, name, 0, 4, b, 4); } finally { RegCloseKey(k); }
    }

    public static string Hklm(string path) {
        IntPtr k; int r = RegOpenKeyExW(HKLM_ROOT, path, 0, READ_CONTROL | 0x100, out k);
        if (r != 0) return "open=" + r;
        RegCloseKey(k); return "open=0";
    }

    // 정리 비상구: 주인의 숨은 WRITE_DAC로 DACL만 ME 전체 권한으로(OWNER RIGHTS ACE를 쓰지 않았으므로 늘 됨)
    public static string FixDacl(string path) {
        IntPtr sd = Parse("D:(A;;KA;;;" + Me() + ")");
        try {
            IntPtr k; int r = RegOpenKeyExW(HKCU_ROOT, path, 0, WRITE_DAC, out k);
            if (r != 0) return "open=" + r;
            try { return "fix=" + RegSetKeySecurity(k, DACL, sd); } finally { RegCloseKey(k); }
        } finally { LocalFree(sd); }
    }

    public static int DeleteBase(string path) { return RegDeleteTreeW(HKCU_ROOT, path) == 0 ? RegDeleteKeyW(HKCU_ROOT, path) : -1; }
    public static int Exists(string path) { IntPtr k; int r = RegOpenKeyExW(HKCU_ROOT, path, 0, 1, out k); if (r == 0) RegCloseKey(k); return r; }
}
'@
Add-Type -TypeDefinition $src
$rand = -join ((48..57) + (97..122) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$base = "Software\sumun-net5g-review-$rand"
$me = [N5GProbe]::Me()
$svc = 'S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887'
function Show([string]$s) { $s.Replace($me, 'ME') }
"0.integrity = " + ((whoami /groups) -match 'Mandatory Level' | ForEach-Object { ($_ -split '\s{2,}')[0] })
# 도우미 parameters_sddl()의 BA 자리 → ME
$plan = "O:${me}G:SYD:P(A;;KA;;;SY)(A;;KA;;;$me)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;$svc)"
$want = [N5GProbe]::Form($plan)
"1.want(sddl_form) = " + (Show $want)
[void][N5GProbe]::CreatePlain($base)
try {
    # A: 새 설치 길
    "A.create  " + [N5GProbe]::CreateWith("$base\a", $plan)
    $a = [N5GProbe]::Read("$base\a"); "A.read    = " + (Show $a) + "  eq_want=" + ($a -ceq $want)
    # B: 업데이트 길 — 새 설치 길로 만든 키(= NET-5d 첫 설치 뒤)에 같은 SD를 SetSecurityInfo로 다시 걸기
    "B.setinfo " + [N5GProbe]::SetInfo("$base\a", $plan, $true)
    $b = [N5GProbe]::Read("$base\a"); "B.read    = " + (Show $b) + "  eq_want=" + ($b -ceq $want) + "  eq_A=" + ($b -ceq $a)
    # B2: 한 번 더(업데이트 두 번째)
    [void][N5GProbe]::SetInfo("$base\a", $plan, $true)
    $b2 = [N5GProbe]::Read("$base\a"); "B2.read   = " + (Show $b2) + "  eq_B=" + ($b2 -ceq $b)
    # C: 상속 그대로인 옛 키에 업데이트 길
    "C.create  " + [N5GProbe]::CreatePlain("$base\c")
    "C.before  = " + (Show ([N5GProbe]::Read("$base\c")))
    "C.setinfo " + [N5GProbe]::SetInfo("$base\c", $plan, $true)
    $c = [N5GProbe]::Read("$base\c"); "C.read    = " + (Show $c) + "  eq_want=" + ($c -ceq $want) + "  eq_B=" + ($c -ceq $b)
    # D: 비교 — RegSetKeySecurity로 다시 걸기(B 뒤 상태에서, 그리고 새 키에서)
    "D.regset  " + [N5GProbe]::SetRaw("$base\a", $plan)
    $d = [N5GProbe]::Read("$base\a"); "D.read    = " + (Show $d) + "  eq_want=" + ($d -ceq $want)
    "D2.create " + [N5GProbe]::CreatePlain("$base\d2")
    "D2.regset " + [N5GProbe]::SetRaw("$base\d2", $plan)
    $d2 = [N5GProbe]::Read("$base\d2"); "D2.read   = " + (Show $d2) + "  eq_want=" + ($d2 -ceq $want)
    # E: SetSecurityInfo에 PROTECTED 비트를 빼면
    "E.create  " + [N5GProbe]::CreateWith("$base\e", $plan)
    "E.setinfo " + [N5GProbe]::SetInfo("$base\e", $plan, $false)
    $e = [N5GProbe]::Read("$base\e"); "E.read    = " + (Show $e) + "  eq_want=" + ($e -ceq $want)
    # F: 값과 하위 키가 있는 키에 SetSecurityInfo — 하위 키 SD가 바뀌는지(전파). 하위 키는 상속 그대로(부모 CI 없음이면 상속 0)
    "F.create  " + [N5GProbe]::CreateWith("$base\f", "O:${me}G:SYD:P(A;CI;KA;;;$me)")
    "F.child   " + [N5GProbe]::CreatePlain("$base\f\child")
    "F.val     " + [N5GProbe]::AddValue("$base\f", 'Planted')
    "F.child_before = " + (Show ([N5GProbe]::Read("$base\f\child")))
    "F.setinfo " + [N5GProbe]::SetInfo("$base\f", $plan, $true)
    "F.child_after  = " + (Show ([N5GProbe]::Read("$base\f\child")))
    "F.parent_after = " + (Show ([N5GProbe]::Read("$base\f")))
    # G: 왕복 꼴이 AI를 지우는지(문자열 비교 느슨화 후보 확인용)
    "G.form(PAI) = " + (Show ([N5GProbe]::Form($plan.Replace('D:P(', 'D:PAI('))))
    "G.form(ID)  = " + (Show ([N5GProbe]::Form($plan.Replace('(A;;KR;;;BU)', '(A;ID;KR;;;BU)'))))
    # H: HKLM 읽기만 — 지금 이 PC에 sumun-collector 키가 있는가
    "H.hklm_service = " + [N5GProbe]::Hklm('SYSTEM\CurrentControlSet\Services\sumun-collector')
    "H.hklm_params  = " + [N5GProbe]::Hklm('SYSTEM\CurrentControlSet\Services\sumun-collector\Parameters')
} finally {
    # F의 하위 키는 부모 CI ACE를 잃었을 수 있음 — 주인 ME라 RegDeleteTree가 RC/WD 없이도 지우지 못하면 아래 줄로 드러남
    $del = [N5GProbe]::DeleteBase($base)
    if ($del -ne 0) {
        "9.first_delete = $del → 비상구"
        foreach ($p in @("$base\f\child", "$base\f", "$base\a", "$base\c", "$base\d2", "$base\e", $base)) { "9.fix[$($p.Replace($base,'base'))] " + [N5GProbe]::FixDacl($p) }
        $del = [N5GProbe]::DeleteBase($base)
    }
    "9.delete = $del"
    "9.left = " + ([N5GProbe]::Exists($base) -eq 0)
}
