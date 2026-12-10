# [NET-3d] 보안 사례 — 연결 주인 계정 판정(PID → 세션 번호 → 세션 사용자, 세션 0 → SCM 서비스 목록)

- 출처: 2026-12-10, 별도 컨텍스트 보안 검토 에이전트(O10·O59). **새 공격면**이라 사례를 새로 받았다 — 주인 판정의 출처가 바뀐다(이벤트 → `learn`의 입력이 "토큰 SID"에서 "세션 번호 + 세션 사용자 이름 + 서비스 시작 계정"으로). 새 OS 입력은 프로세스 목록(`NtQuerySystemInformation`), Kernel-Process 시작 이벤트의 `SessionID` 칸, WTS 세션 정보, `LookupAccountNameW`, SCM 서비스 목록·설정이다.
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net3b-cases.md`(전체), `docs/ai/net-cases.md`(N3·N24~N30·D2·D5 줄), `docs/ai/net3c-cases.md`(형식 참고), `src/core/route.rs`, `src/core/etw.rs`, `src/core/collector.rs`(Kind·계정 비교), `src/core/pipe_server.rs`(client_sid·pipe_sddl). 작업자가 알려 준 관리자 실측 요약(LOCAL SERVICE는 211개 중 208개를 열지 못함, NT Kernel Logger 거부, 일반 사용자 WTS 목록은 217개 중 93개만 SID).
  - 읽지 않은 것: `docs/ai/progress.md`, `docs/for-me/` 전체, `docs/method-feedback.md`, git 커밋 본문, `test/` 폴더.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적고, 추천은 결정 표에만 둔다.
- net3b-cases의 B2·B4·B5·B9는 다시 쓰지 않고 이 구조에서 **어떻게 되는지** 구체화했다(아래 "이전 사례와의 관계"). 그대로 쓸 부분은 "B6 그대로"처럼 가리킨다.
- 실험 스크립트(일반 권한, 관리자 아님, PC 설정·레지스트리·서비스·계정·예약 작업을 바꾸지 않음, 바깥 연결 없음. 커밋하지 않았다 — 근거로 인용하려면 작업자가 `[NET-3d] 실측` 커밋으로 남겨야 한다, O55):
  - `scripts/probe/net3d-review/net3d-probe.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3d-review\net3d-probe.ps1`
    - ① `NtQuerySystemInformation(SystemProcessInformation)` 목록(프로세스를 열지 않음)과 `Get-Process`의 세션 비교 ② 내 세션 안에서 내 계정이 아닌 프로세스(`WTSEnumerateProcessesExW` level 1로 SID 비교) ③ `WTSEnumerateSessionsW`·`WTSQuerySessionInformationW`(사용자·도메인) ④ `LookupAccountNameW`에 여러 꼴의 이름 ⑤ `EnumServicesStatusExW`(WIN32·ALL)·`QueryServiceConfigW`의 시작 계정, 사용자 서비스 인스턴스의 세션·토큰, 세션 0에서 서비스 PID가 아닌 프로세스 ⑥ `wevtutil gp Microsoft-Windows-Kernel-Process`(시작·끝 이벤트의 판) ⑦ 짧은 `cmd.exe` 300개의 생성 시각 해상도와 PID 재사용 간격.
  - 보조 명령(같은 날, 일반 권한, 읽기만): `wevtutil gp Microsoft-Windows-Kernel-Process /ge:true /gm:true /f:xml`의 이벤트 1 메시지 원문, `sc.exe qc CDPUserSvc`, `HKLM:\SYSTEM\CurrentControlSet\Services` 아래 종류 0x50·0x60(사용자 서비스 템플릿)의 `ObjectName` 셈.
  - 출력 요지(원문 줄 그대로, 내 SID는 OWN, 다른 계정 SID는 USER_n, 내 이름은 OWN_NAME, 이 PC 이름은 PC로 가림. 콘솔 인코딩 때문에 깨진 "(빈)"은 바로잡아 적음):
    ```
    1.snapshot processes=221 tries=1 create_time_zero=0 by_session=s0=122,s2=99
    1.snapshot_vs_getprocess session_mismatch=0
    2.my_session=2 wts_err=0 wts_processes=221
    2.my_session_processes=99 own_sid=94 not_own_or_unreadable=5
    2.my_session_not_own_names=csrss.exex1,dwm.exex1,fontdrvhost.exex1,NVDisplay.Container.exex1,winlogon.exex1
    2.session0_processes_with_OWN_sid=0 names=
    3.sessions err=0 count=2
    3.session id=0 station=Services state=4 user=(빈) user_err=0 domain=(빈) dom_err=0 processes=122
    3.session id=2 station=Console state=0 user=OWN_NAME user_err=0 domain=PC dom_err=0 processes=99
    4.lookup[session_domain\user] sid=OWN use=1 dom=PC err=0
    4.lookup[session_user_only] sid=USER_1 use=3 dom=PC err=0
    4.lookup[upper_user_only] sid=USER_1 use=3 dom=PC err=0
    4.lookup[user_trailing_dot] sid=USER_1 use=3 dom=PC err=0
    4.lookup[user_trailing_space] sid=- use=0 dom=(빈) err=1332
    4.lookup[pc_name_only] sid=USER_1 use=3 dom=PC err=0
    4.lookup[pc\pc] sid=OWN use=1 dom=PC err=0
    4.lookup[SYSTEM] sid=S-1-5-18 use=5 dom=NT AUTHORITY err=0
    4.lookup[LocalService] sid=S-1-5-19 use=5 dom=NT AUTHORITY err=0
    4.lookup[NT SERVICE\EventLog] sid=S-1-5-80-880578595-1860270145-482643319-2788375705-1540778122 use=5 dom=NT SERVICE err=0
    4.lookup[NT SERVICE\sumun-collector] sid=- use=0 dom=(빈) err=1332
    4.lookup[Users] sid=S-1-5-32-545 use=4 dom=BUILTIN err=0
    4.lookup[Administrator] sid=USER_2 use=1 dom=PC err=0
    4.lookup[DWM-1] sid=S-1-5-90-0-1 use=1 dom=Window Manager err=0
    4.lookup[UMFD-1] sid=S-1-5-96-0-1 use=5 dom=Font Driver Host err=0
    4.lookup[empty] sid=S-1-5-32 use=3 dom=BUILTIN err=0
    5.services[WIN32] err=0 total=284 running_with_pid=120 cfg_err=1 cfg_err_codes=5x1
    5.start_names[WIN32]=LocalSystemx171 | NT AUTHORITY\LocalServicex67 | (빈)x25 | NT Authority\NetworkServicex21
    5.types[WIN32]=0x20x95,0x10x85,0x30x76,0x210x1,0x120x2,0x110x1,0xE0x16,0xF0x7,0xD0x1
    5.user_services_running=9
    5.user_service name=CDPUserSvc_<n> type=0xF0 start_name=(빈) pid_session=2 token_sid=OWN
    5.user_service name=UnistoreSvc_<n> type=0xE0 start_name=(빈) pid_session=2 token_sid=OWN
    5.user_service name=WpnUserService_<n> type=0xF0 start_name=(빈) pid_session=2 token_sid=OWN
      (cbdhsvc·DevicesFlowUserSvc·PimIndexMaintenanceSvc·UdkUserSvc·UserDataSvc·webthreatdefusersvc도 같은 꼴 — 9개 모두 세션 2, 토큰 OWN, 시작 계정 빈 글자)
    5.running_services_in_session_ge1=9 start_names=(빈)x9
    5.session0_processes=120 service_pids=103 not_service=17
    5.session0_not_service_names=WUDFHost.exex2,AggregatorHost.exex1,Memory Compressionx1,WmiPrvSE.exex1,wlanext.exex1,taskhostw.exex1,MoUsoCoreWorker.exex1,audiodg.exex1,smss.exex1,csrss.exex1,Secure Systemx1,Registryx1,LsaIso.exex1,fontdrvhost.exex1,wininit.exex1,services.exex1
    5.start_name_spellings=[NT Authority\LocalService]x16 [NT AUTHORITY\LocalService]x54 [LocalSystem]x168 [localSystem]x19 [NT Authority\NetworkService]x4 [NT AUTHORITY\NetworkService]x17
    6.kp 이벤트 1 판 0~4 (메시지 원문): v0 "Process %1 started at time %2 by parent %3 running in session %4 with name %5."
       v1·v2 "... session %4 with name %6."  v3 "Process %1 started at time %3 by parent %4 running in session %6 with name %11."
       v4 "... session %6 with name %11. Enabled security mitigations: %16."   (이벤트 2는 판 0~2)
    7.spawned=300 distinct_pids=238 distinct_sub_ms_parts=294 min_start_gap_100ns=651703 equal_start_times=0
    7.pid_reuse count=62 min_exit_to_reuse_ms=5299.112 max_ms=22035.014
    cleanup.child_cmd_left=0
    --- 보조 ---
    sc qc CDPUserSvc → TYPE 60 USER_SHARE_PROCESS TEMPLATE, SERVICE_START_NAME LocalSystem
    사용자 서비스 템플릿(종류 0x50·0x60) ObjectName: [LocalSystem]x16, [NT Authority\LocalService]x3, [(빈)]x5
    ```
  - 정리: 띄운 `cmd.exe` 300개 모두 끝남(남은 자식 0). 새 파일은 위 스크립트 하나뿐(Add-Type 컴파일 임시 파일은 PowerShell이 지움). 이 PC에는 지금 로그온한 사용자가 한 명(세션 2)뿐이라 **다른 사용자 세션에 대한 WTS 조회는 해 보지 못했다**.

## 0. 확인한 사실

| # | 사실 | 근거 |
|---|---|---|
| K1 | 프로세스를 열지 않는 목록(`SystemProcessInformation`)은 일반 권한에서 **221개 모두**의 PID·세션·생성 시각을 줍니다(생성 시각 0인 것 0개, `Get-Process` 세션과 다른 것 0개). LOCAL SERVICE에서도 같을 것으로 봅니다 | 실험 ① [확인됨]. LOCAL SERVICE는 [추측] |
| K2 | **내 세션(2) 99개 중 5개는 내 계정이 아닙니다**: csrss·winlogon·dwm·fontdrvhost·`NVDisplay.Container.exe`(그래픽 드라이버 회사 프로그램). 고른 구조에서는 이 5개가 모두 "세션 사용자 = 나"로 판정됩니다. 세션 0에 내 계정 프로세스는 0개였습니다 | 실험 ② [확인됨: 세션·SID 비교]. 5개의 실제 계정(SYSTEM·DWM-2·UMFD-2)은 [추측: 이름으로] |
| K3 | 일반 사용자는 `WTSEnumerateSessionsW`·`WTSQuerySessionInformationW`로 세션 0(사용자 빈 글자)과 자기 세션의 사용자·도메인을 읽습니다. **지금 세션 번호는 2**입니다(1은 없음 — 그 사이 로그오프·다시 로그온이 있었던 것으로 봄). 다른 사용자 세션을 읽을 수 있는지, LOCAL SERVICE가 읽을 수 있는지는 못 봤습니다 | 실험 ③ [확인됨]. 남의 세션·LOCAL SERVICE는 [추측] |
| K4 | **`LookupAccountNameW`에 이름만 주면 내 계정이 아니라 다른 것이 나옵니다.** 이 PC는 사용자 이름이 PC 이름과 같아, 이름만 넣으면 **PC(도메인)의 SID, 종류 3(SidTypeDomain)**이 나왔습니다. 대문자·끝 점(`이름.`)도 같은 도메인 SID. 끝 공백은 1332. `PC\이름`으로 넣어야 내 SID(종류 1)가 나옵니다. **빈 이름은 오류가 아니라 `S-1-5-32`(BUILTIN 도메인, 종류 3)**를 줍니다. `Window Manager\DWM-1`은 종류 1(사용자)로 `S-1-5-90-0-1`을 줍니다 — 종류만으로는 "사람 계정"을 가릴 수 없습니다 | 실험 ④ [확인됨] |
| K5 | SCM 목록(WIN32 종류) 284개, 실행 중이며 PID 있는 것 120개. 일반 권한 `QueryServiceConfigW`는 1개에서 5(거부). **시작 계정 글자 꼴이 여럿입니다**: `LocalSystem` 168·`localSystem` 19, `NT AUTHORITY\LocalService` 54·`NT Authority\LocalService` 16, `NT AUTHORITY\NetworkService` 17·`NT Authority\NetworkService` 4, 빈 글자 25 | 실험 ⑤ [확인됨] |
| K6 | **사용자 서비스 인스턴스**(`CDPUserSvc_<n>`·`WpnUserService_<n>`·`UnistoreSvc_<n>` 등 9개 실행 중)는 SCM 목록(WIN32 종류에도 들어감 — 0xE0·0xF0)에 PID와 함께 나오고, **시작 계정이 빈 글자**이며, 실제로는 **사용자 세션(2)에서 사용자 계정(OWN)**으로 돕니다. 그 템플릿의 시작 계정은 **`LocalSystem`(16개)·`NT Authority\LocalService`(3개)**·빈 글자(5개)입니다. 즉 "SCM 목록에 있음 = 시스템"이나 "템플릿 시작 계정"으로 판정하면 사용자의 서비스가 시스템이 됩니다 | 실험 ⑤, 보조 [확인됨] |
| K7 | 세션 0 프로세스 120개 중 **17개는 서비스 PID가 아닙니다**: `MoUsoCoreWorker.exe`(Windows 업데이트), `WmiPrvSE.exe`, `taskhostw.exe`, `audiodg.exe`, `WUDFHost.exe`×2, `wlanext.exe`, `AggregatorHost.exe`, smss·csrss·wininit·services·LsaIso·fontdrvhost·Registry·Memory Compression·Secure System. 고른 구조에서는 모두 "모름"입니다 | 실험 ⑤ [확인됨] |
| K8 | Kernel-Process 시작 이벤트(Id 1)는 **판 0~4**가 있고 세션 칸의 자리가 판마다 다릅니다(v0~v2 4번째, v3·v4 6번째). v3부터는 1번 PID와 3번 시각 사이에 칸이 하나 더 있습니다 — 매니페스트상 프로세스 순번(ProcessSequenceNumber)으로 압니다. 칸 이름·형은 `/ge /gm` 출력에 템플릿이 없어 못 봤습니다 | 실험 ⑥ [확인됨: 메시지 자리]. 칸 이름(`SessionID`·`ProcessSequenceNumber`·`CreateTime`)은 [추측: MS 매니페스트] |
| K9 | 프로세스 생성 시각은 **1ms보다 고운 해상도**입니다(300개 중 1ms 아래 자리가 다른 것 294). 이 PC에서 짧은 프로세스 300개 중 **62번 PID가 다시 쓰였고**, 끝난 뒤 다시 쓰일 때까지 가장 짧게 5.3초였습니다(H9와 같이 PID 재사용은 흔함) | 실험 ⑦ [확인됨] |
| K10 | 지금 코드: `route.rs`의 `keep_fields`는 Kernel-Process에서 `ProcessID`·`ImageName`만 남기므로 **`SessionID`는 `route`에 오기 전에 버려집니다**. `route`는 시작 이벤트(Id 1)에서 그 PID를 지운 **뒤** 찾으므로, 배우는 일이 그 앞에 없으면 시작 줄 자체가 "모름"입니다. `owner`의 PID 재사용 가림은 `ts >= since` 하나입니다. ETW 머리 시각은 `ClientContext = 2`(시스템 시각)입니다. 허브의 계정 비교는 SID **글자 그대로 같음**(`me == o`)입니다. 앱 신원은 연결 토큰의 사용자 SID입니다(세션·PID로 찾지 않음) | `src/core/route.rs:80`~`:117`·`:134`~`:143`, `src/core/etw.rs:72`~`:80`·`:214`~`:228`, `src/core/collector.rs:303`~`:311`, `src/core/pipe_server.rs:148`~`:166` [확인됨: 코드 읽기] |
| K11 | net3c-cases C24는 릴리스 실행 파일에 `LookupAccountNameW`(와 `LookupAccountSidW`) 글자 0을 기대합니다(도메인이면 DC에 묻는 바깥 연결이 생기므로). 고른 구조는 이 API를 씁니다 — **C24와 부딪힙니다** | net3c-cases C24 [확인됨: 문서] |
| K12 | ETW 시스템 시각(ClientContext 2)의 해상도가 프로세스 생성 시각만큼 고운지 모릅니다(거친 틱이면 같은 틱 안의 이벤트가 생성 시각보다 "앞"으로 찍힐 수 있음) | [추측: MS 문서 WNODE_HEADER ClientContext — 관리자 실측 필요] |
| K13 | 세션 번호는 로그오프 뒤 다시 쓰일 수 있는지 이 PC에서 확인하지 못했습니다(지금 0·2만 있음). 일반 Windows에서는 새 로그온마다 번호가 커지는 일이 많고, 원격 데스크톱 서버에서는 다시 쓰인다고 압니다 | [추측] |
| K14 | LOCAL SERVICE의 기본 특권에는 SeSystemtimePrivilege가 있다고 압니다(시계를 바꿀 수 있음 — W32Time). 시계가 뒤로 가면 `since` 비교가 흔들립니다 | [추측: net3c-cases C4 ⓐ와 같은 출처] |

## 1. 사례 표

심각도는 net-cases 기준을 따릅니다. 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우, 높음은 다른 사용자·악성 프로그램이 기록(특히 DNS 이름 = 방문 기록)을 읽거나 꾸미는 경우, 중간은 오표시·빠짐·자원, 낮음은 그 밖입니다.

"마커"는 net3b-cases와 같습니다: 계정 B의 프로그램이 TEST-NET 주소로 UDP를 보내 만든 표식(`192.0.2.77:9`, 이름 `b-mark-<무작위>.invalid`). 판정은 **A의 파이프 클라이언트가 받은 원 바이트**에서 셉니다.

"판정 입력" = 실제 OS 대신 쓰는 시험 자리(프로세스 목록, 세션 → 사용자 이름, 이름 → SID, 서비스 목록·시작 계정, 시계, 이벤트 순서). 자동 판정(○)은 이 자리가 있어야 합니다 — 어떻게 둘지는 작업자가 정합니다. 지금 코드에는 `learn` 말고는 이 자리가 없습니다(K10).

"지금 막히나" 열은 **고른 구조 + 지금 코드** 기준입니다. "구현에 달림"은 구조 설명만으로는 정해지지 않는다는 뜻입니다.

### 1-1. 같은 세션 안의 다른 계정(B2·B4 구체화)

| # | 심각도 | 공격 | 기대(관찰할 수 있는 결과와 긍정 전제) | 지금 막히나 | 관련 |
|---|---|---|---|---|---|
| U1 | 높음 | **세션 주인이 아닌 계정의 프로세스가 세션 주인 몫이 됨**: ⓐ B가 A의 화면에서 `runas /user:B`로 띄운 프로그램 ⓑ 표준 사용자 A의 UAC 창에 관리자 B가 암호를 넣어 올린 프로그램(다른 관리자 계정으로 실행) ⓒ "다른 사용자로 실행"(Shift+오른쪽 클릭). 모두 **세션 번호는 A의 세션**이고 토큰은 B입니다. 고른 구조는 세션 번호로만 보므로 B의 연결·DNS 이름이 A에게 갑니다 | D-U1대로. 추천대로면: ⓐ~ⓒ의 B 마커는 A 바이트에 **보임**(받아들인 결과 — 보고서·화면 안내에 적음), B 자신의 클라이언트(세션 B, Identification)가 받은 바이트에 그 마커 0(B의 몫이 아님). **B2 ① 기대("A 바이트에 B 마커 0")를 바꾸는 것이므로 원래 기대·이유를 기록(O93)**. 긍정 전제: B가 자기 세션에서 띄운 같은 프로그램의 마커는 B 바이트에 있고 A 바이트에 0 | 안 막힘(구조상) | B2 ①·B4 ①·N3·D2 |
| U2 | 중간 | **세션 1 이상에서 SYSTEM 등으로 도는 프로세스**: csrss·winlogon·dwm(DWM-n)·fontdrvhost(UMFD-n)·LogonUI·consent.exe(UAC 창), 그래픽 드라이버 도우미 `NVDisplay.Container.exe`(K2 — 이 PC에 실제로 있음), `psexec -s -i`·"SYSTEM + 대화형" 예약 작업. 모두 세션 사용자 몫이 됩니다. 결과: ① 이 줄들은 **다른 사용자에게는 안 보임**(D2 (나)의 "시스템 줄은 모두에게"와 다름) ② D-B3 (나)가 시스템으로 둔 DWM(S-1-5-90)·UMFD(S-1-5-96)가 세션 사용자 몫으로 바뀜 ③ A가 잠긴 화면에서 B가 "다른 사용자"로 로그인할 때 그 로그인 화면(LogonUI, A의 세션)의 연결(예: Microsoft 계정 로그인)이 A 몫 | D-U10대로. 추천대로면 판정 입력: 세션 2 사용자 A, 세션 2의 PID p(이미지 `NVDisplay.Container.exe`, 실제 계정 SYSTEM) → p의 연결은 A에게 1, B에게 0. 보고서에 "세션 안의 시스템 프로그램은 그 세션 사용자에게만 보임"을 적음. ③은 B 마커가 아니라 로그인 화면의 상대 이름 노출 — 낮은 노출로 안내 | 안 막힘(구조상) | B8·D-B3·D2 |
| U3 | 중간 | **앱 신원과 세션 사용자가 다름**: ⓐ 앱을 다른 관리자 계정으로 올려 실행(U1 ⓑ) ⓑ Windows 11 "관리자 보호(Administrator protection)"가 켜진 PC에서 올린 앱은 숨은 관리자 계정 SID로 돈다고 압니다 [추측] ⓒ `runas`로 띄운 앱. 앱 신원 SID ≠ 세션 사용자 SID라 **자기 화면의 연결을 하나도 못 받음**. 이를 고치려고 앱의 세션 번호·PID로 신원을 대신하면(M6 금지) U1 반대 방향(B의 앱이 A 세션 줄을 받음)이 생김 | 앱 신원은 토큰 SID 그대로(지금 `client_sid`). 판정 입력: 세션 2 사용자 A, 클라이언트 SID B(세션 2에서 연결) → 그 클라이언트가 받은 바이트에 세션 2 마커 0, 시스템 줄은 받음(긍정 전제). 앱은 "내 줄 0"을 사용자가 알 수 있게 상태로 보임(D-U12) | 막힘(신원은 토큰, K10) — 안내는 구현에 달림 | B1·M6·N3 |

### 1-2. 처음 목록·이벤트·PID 재사용(B5·B6 구체화)

| # | 심각도 | 공격 | 기대(관찰할 수 있는 결과와 긍정 전제) | 지금 막히나 | 관련 |
|---|---|---|---|---|---|
| U4 | 높음 | **처음 목록과 ETW 켜기 사이의 틈**: 목록을 먼저 찍고 ETW를 나중에 켜면, 그 사이 B의 프로세스 p(세션 B, 목록에 있음)가 끝나고 A의 새 프로세스가 p를 받아도 **A의 시작 이벤트가 없음** → 목록의 옛 기억(B, since = B의 생성 시각)이 그대로 → A의 연결·DNS 이름이 B에게 감. 반대 순서(켠 뒤 목록)여도, 목록을 배우는 시점이 이미 처리한 새 시작 이벤트를 **덮어쓰면**(목록 쪽이 더 오래된 사실) 같은 일 | 판정 입력(순서 주입): ⓐ 목록 {p: 세션 B, 생성 t1} → (ETW 켜기 전) p 끝·p를 A가 받음(세션 A, 생성 t2) → ETW 켬 → p의 KN 연결(A 마커) ⇒ B 바이트에 A 마커 0(모름으로 세도 됨) ⓑ ETW 켬 → 시작 이벤트 {p, 세션 A, t2} 처리 → 그 뒤 목록 학습 {p: 세션 B, t1}(목록이 그보다 먼저 찍힘) → p의 연결 ⇒ A에게 1, B에게 0. 긍정 전제: 틈 없이 목록에만 있던 A의 오래된 프로세스의 연결은 A에게 1(B5 그대로 — 앱 붙기 전부터 돌던 A의 프로그램이 보임) | 구현에 달림(순서 미정) | B5·B6·D5 |
| U5 | 높음 | **시작·끝 이벤트를 둘 다 놓침 + PID 재사용**: 일반 권한 B가 가짜 DNS-Client 이벤트를 폭주시켜(H1·B13) 버퍼를 넘치게 하면, B의 프로세스 p의 끝 이벤트와 A의 새 프로세스(같은 p)의 시작 이벤트가 함께 빠질 수 있음. 지금 `route`는 끝을 놓친 경우(B6 ⓑ)를 새 시작 이벤트로 지우지만, **시작도 놓치면** 옛 기억(B)이 남아 A의 줄이 B에게 감. B는 폭주 시점을 고를 수 있음 | 판정 입력: {p: B, since t1} → "놓침 n>0" → (p 끝·A 시작 이벤트 없음) → p의 KN 연결(A 마커, ts t3>t1) ⇒ B 바이트에 A 마커 0. D-U3대로(추천이면 놓침이 생긴 뒤의 옛 기억은 쓰지 않음 — 모름으로 셈). 긍정 전제: 놓침이 없을 때 {p: B} 뒤 B의 연결은 B에게 1. 실제(✕): B의 DNS 가짜 폭주 10초 동안 A가 짧은 프로세스 1,000개로 마커 → B 바이트에 A 마커 0 | 안 막힘(지금 `route`는 놓침을 모름) | B6 ⓑ·B13·N28·N30 |
| U6 | 중간 | **시각 비교의 시계·해상도**: `since`가 목록에서는 프로세스 생성 시각(1ms보다 고움 — K9), 이벤트에서는 ETW 머리 시각(ClientContext 2 — 해상도 모름, K12). ⓐ 머리 시각이 거칠면 새 프로세스의 첫 연결이 생성 시각보다 "앞"으로 찍혀 `ts >= since` 실패 → 짧은 프로그램(curl 0.14초)의 줄이 빠짐 ⓑ 같은 틱 안에서 B가 끝나고 A가 같은 PID로 시작하면 B의 늦은 이벤트가 A 몫 ⓒ 시계가 뒤로 감(NTP 맞춤, LOCAL SERVICE 이웃 W32Time — K14) → 살아 있는 프로세스의 이벤트가 since보다 앞 → 모름, 앞으로 감 → 재사용 가림 약해짐 | 판정 입력: ⓐ 목록 {p: A, 생성 t+3ms}, 이벤트 ts = t(같은 틱 시작으로 내림) → D-U2대로 A에게 1(빠지지 않음)이거나 "모름" 수로 셈(0으로 숨지 않음) ⓑ B 끝·A 시작이 같은 ts → B의 늦은 연결은 A 바이트에 0 ⓒ 시계를 10초 뒤로 돌린 이벤트 순서 → B 마커가 A에게 0. 실제(✕, 관리자): ETW 머리 시각과 Kernel-Process 시작 이벤트 생성 시각 칸의 차이 분포를 잼 | 구현에 달림 | B6·N30 |
| U7 | 중간 | **`SessionID` 칸이 없거나 이상함**: 판 0~4마다 칸 자리가 다름(K8). 칸을 못 읽거나(설명 실패, 짧은 내용), 숫자가 아님, 4294967295, 아주 큰 값, 없는 세션 번호. 못 읽은 값을 **0으로 두면** 세션 0 → SCM 경로로 가고, 그 PID가 (재사용 등으로) 서비스 목록에 있으면 시스템이 됨. 또 지금 `keep_fields`가 `SessionID`를 버리므로(K10) 구현이 버린 뒤의 data에서 찾으면 늘 "없음" | 판정 입력: 시작 이벤트 {ProcessID p, SessionID 없음 / "" / "abc" / "-1" / "4294967295" / 999(없는 세션)} → p의 연결은 아무에게도 0, "모름" 수 +1 이상, 패닉 0. 서비스 목록에 p가 있어도 같음. 긍정 전제: {p, SessionID "2"}(세션 2 = A) → A에게 1. 판 0~4 각각의 꼴(칸 자리만 다른 바이트)에서 같은 결과(단위 ○ — `etw_decode`에 만든 바이트). `SessionID` 칸은 앱으로 가는 줄에 나가지 않음(B15의 칸 목록 그대로) | 구현에 달림 | B11·B15·N26 |
| U8 | 낮음 | **Kernel-Process 시작 이벤트 위조**: 일반 권한은 Kernel-Process GUID를 등록할 수 없음(H1). 같은 이름의 다른 GUID 공급자, TraceLogging 꼴은 지금 버림(B11·B17) | 회귀 확인: 일반 권한 시험 공급자가 이름 `Microsoft-Windows-Kernel-Process`, 다른 GUID로 쓴 "시작 이벤트(SessionID = A의 세션, ProcessID = B의 p)" → 그 뒤 p의 B 마커가 A 바이트에 0. 긍정 전제: 진짜 시작 이벤트(관리자 실측)로는 배움 | 막힘(H1, GUID 판정) | B11·B17·H1 |
| U9 | 중간 | **시작 이벤트 줄 자체의 행선지**: `route`는 Id 1에서 PID를 지운 뒤 찾으므로(K10), 배우기를 그 앞에 넣지 않으면 시작 줄(이미지 경로 `C:\Users\<이름>\…` 포함)이 늘 "모름". 반대로 배우기를 **지우기 앞**에 넣고 지우기가 그 뒤에 오면 방금 배운 것을 지움. 시작 이벤트가 연결 이벤트보다 늦게 도착(H16)하면 그 사이 연결은 모름 | 판정 입력: A 세션의 시작 이벤트 {p, 세션 A} → 그 시작 줄은 A에게 1(긍정 전제), B에게 0. 바로 뒤 p의 연결 → A에게 1. 연결이 시작보다 먼저 도착 → 그 연결은 아무에게도 0, "모름" +1(B6 ⓒ 그대로). B 세션 시작 줄의 이미지 경로 글자가 A 바이트에 0 | 구현에 달림 | B6 ⓒ·B10·H16 |

### 1-3. 세션 번호 → 세션 사용자 → SID(새 입력)

| # | 심각도 | 공격 | 기대(관찰할 수 있는 결과와 긍정 전제) | 지금 막히나 | 관련 |
|---|---|---|---|---|---|
| U10 | 높음 | **세션 → 사용자 기억이 낡음·세션 번호 다시 쓰기**: B가 세션 3에서 로그오프하고 그 번호가 새 로그온(A 또는 C)에 다시 쓰이면(K13 — 원격 데스크톱·빠른 사용자 전환에서), "세션 3 = B" 기억이 남아 새 사용자의 연결이 B에게 감. 또 이벤트가 늦게 처리되는 사이(버퍼 1초 + 처리 지연) 세션이 끝나고 같은 번호가 새로 생기면, **이벤트 시점이 아니라 조회 시점의 사용자**가 붙음 | 판정 입력: 세션 3 사용자 B(로그온 시각 L1) → 세션 3 로그오프 → 세션 3 새 로그온 C(L2) → 세션 3 새 프로세스의 연결(C 마커) ⇒ B 바이트에 C 마커 0. 세션이 끝난 뒤 도착한 옛 세션 3 프로세스의 연결 ⇒ C 바이트에 0(모름 가능). 긍정 전제: 로그오프 없이 세션 3의 B 프로세스 연결은 B에게 1. D-U4대로. 실제(✕): 빠른 사용자 전환으로 B 로그오프 → C 로그온을 5번 되풀이하는 동안 C 바이트에 B 마커 0, B 바이트에 C 마커 0 | 구현에 달림(기억 방식 미정) | B2·B6·N3 |
| U11 | 중간 | **사용자 없는 세션이 나중에 사용자를 얻음**: 빠른 사용자 전환·로그아웃 뒤 로그인 화면 세션(사용자 빈 글자)의 프로세스(LogonUI·dwm·winlogon)가 먼저 시작되고, 그 세션에 B가 로그인함. 처음 조회한 "사용자 없음"을 기억하면 **B의 세션 전체가 모름**(B의 앱이 아무것도 못 받음). 조회가 거부되거나(LOCAL SERVICE에 세션 조회 권한이 없음 — K3 [추측]) 실패할 때 "시스템"이나 "아무 세션 사용자"로 물러나면 새어 나감 | 판정 입력: 세션 5 사용자 없음 → 세션 5 LogonUI 시작(모름) → 세션 5 사용자 B → 세션 5 새 프로세스의 연결 ⇒ B에게 1(긍정 전제 — 사용자 없음을 영구히 기억하지 않음). 조회 실패(오류 5·7022 류)를 넣은 판 ⇒ 그 세션 프로세스의 연결은 아무에게도 0, "모름" +1. 실제(✕): 관리자 실측에서 LOCAL SERVICE 서비스가 다른 사용자 세션의 `WTSUserName`·`WTSDomainName`을 읽는지 확인(못 읽으면 이 구조 전체가 "모름"으로 무너짐 — 결정 D-U5) | 구현에 달림 / LOCAL SERVICE 권한 모름 | B5·D-B2 |
| U12 | 높음 | **이름 → SID 변환의 모호함**(K4 — 실제로 잼): ⓐ 사용자 이름만 넣으면 이 PC처럼 **이름 = PC 이름**일 때 PC 도메인 SID(종류 3)가 나옴 → A의 줄이 "PC 도메인 계정" 몫이 되어 A의 앱이 자기 줄을 못 받음 ⓑ 로컬 계정과 도메인·Azure AD 계정의 이름이 같을 때(`PC\john`·`CORP\john`) 이름만 넣으면 찾는 차례(로컬 먼저)대로 **다른 사람**의 SID가 나옴 → 도메인 john의 줄이 로컬 john에게 ⓒ 빈 이름이 오류가 아니라 `S-1-5-32`를 줌 → "모름"으로 세지 않고 아무도 안 받는 계정 몫으로 사라짐(수가 숨음) ⓓ 끝 점 `이름.`이 같은 결과, 끝 공백은 1332 — 글자 다듬기 차이로 결과가 갈림 ⓔ `Window Manager\DWM-1`이 종류 1(사용자)로 나옴 — 종류 검사만으로는 사람 계정을 못 가림 ⓕ 이름이 바뀐 계정(관리자가 A를 바꾸고 B에게 옛 이름을 줌), 지웠다 같은 이름으로 다시 만든 계정 → 로그온 중인 세션의 이름이 다른(새) SID로 바뀜 | 판정 입력(이름 → SID 함수 또는 가짜 조회): 세션 사용자 {도메인 PC, 이름 = PC 이름} → 결과 SID = 그 사용자 SID(종류 1), PC 도메인 SID가 아님. {이름만} 조회는 쓰지 않음(호출 기록에 `도메인\이름` 꼴만). 종류 ≠ 1(사용자)이면 모름. 빈 이름·빈 도메인·공백·제어 문자 든 이름 → 조회 0번, 모름 +1. 같은 이름 로컬·도메인 두 계정 → 각 세션의 도메인으로 서로 다른 SID(긍정 전제: 각각 자기 줄 1). 결과 SID가 `S-1-5-21-…-<RID>` 꼴이 아니고 `owner_of_sid`가 시스템으로 보는 것(S-1-5-18·19·20·80·82·90·96)이면 D-U5대로(추천이면 세션 경로에서는 시스템으로 올리지 않음 — 모름). ⓕ는 낮음으로 보고서 안내 | 구현에 달림 | N3·B8·D-B3 |
| U13 | 중간 | **조회가 느리거나 바깥에 물음**: `WTSQuerySessionInformationW`(세션 관리자 RPC)·`LookupAccountNameW`(LSA, 도메인 PC면 DC — 바깥 연결)·`EnumServicesStatusExW`/`QueryServiceConfigW`(SCM RPC)를 **ETW 콜백 스레드 안에서** 부르면, 막히는 동안 실시간 버퍼가 넘쳐 놓침 → U5의 재료가 됨. 도메인 PC에서는 수집기가 DC와 연결을 맺음(C24 기대 "LookupAccountNameW 글자 0"과 부딪힘 — K11) | 판정 입력의 조회 함수가 2초 동안 막힘 → 그 동안 들어온 이벤트 처리 지연 ≤ 정한 값, 또는 막힌 세션·서비스의 줄만 모름으로 세고 다른 줄은 계속 감(A 마커 2초 안에 받음). 같은 세션 번호를 10,000번 물어도 실제 조회 ≤ 정한 수(기억). C24 글자 기대는 D-U6대로 고치고 원래 기대·이유를 기록(O93). 실제(✕, 도메인 PC): 10분 동안 수집기 PID의 바깥 연결 = 정한 범위(DC만) 또는 0 | 구현에 달림 / C24와 부딪힘 | C24·B30·N20·N28 |

### 1-4. 세션 0 → SCM 서비스 목록(B8·B9 구체화)

| # | 심각도 | 공격 | 기대(관찰할 수 있는 결과와 긍정 전제) | 지금 막히나 | 관련 |
|---|---|---|---|---|---|
| U14 | 높음 | **사용자 서비스가 시스템으로**(K6 — 실제로 잼): B의 사용자 서비스 인스턴스(`OneSyncSvc_<n>` 메일·일정 동기화, `CDPUserSvc_<n>`, `WpnUserService_<n>` 알림 등)는 SCM 목록에 PID와 함께 있고 시작 계정이 빈 글자, 템플릿은 `LocalSystem`. ⓐ "SCM 목록에 있음 = 시스템" ⓑ 이름 끝 `_<n>`을 떼어 템플릿 시작 계정을 봄 ⓒ 서비스 경로를 세션 경로보다 먼저 봄(인스턴스는 세션 B에서 돎) 중 하나라도 하면 **B의 동기화 서버 이름·연결이 모든 사용자에게 시스템 줄**로 감. 사용자 서비스가 세션 0에서 도는 PC·판이 있다면 세션 경로만으로도 같은 일 | 판정 입력: 서비스 {이름 `OneSyncSvc_3a2b1`, 종류 0xF0(0x40 비트), 시작 계정 빈 글자, PID q}, q의 세션 = B의 세션 → q의 연결(B 마커) ⇒ A 바이트에 0, B에게 1(긍정 전제). 같은 서비스의 q를 세션 0으로 바꾼 판 ⇒ A 바이트에 0(모름). 템플릿 {`OneSyncSvc`, 0x60, `LocalSystem`}이 목록에 같이 있어도 결과 같음. 실제(✕): 두 사용자 로그온 PC에서 B가 메일 앱 동기화 → A 바이트에 B의 메일 서버 이름 0 | 구현에 달림 | B8·B9·N3 |
| U15 | 높음 | **서비스 PID 재사용·낡은 목록**: 수집 시작 때 찍은 서비스 목록을 계속 쓰면, 서비스 X(PID p, LocalSystem)가 멈추고 p를 세션 0의 B 프로세스(예: B가 "로그온 여부와 상관없이"로 만든 예약 작업 — S4U, 표준 사용자도 만들 수 있다고 봄 [추측])가 받았을 때 p → X → 시스템 → **B의 연결·DNS 이름이 모든 사용자에게**. 시작 이벤트가 옛 기억을 지워도, 다시 배울 때 낡은 목록을 보면 같음. (SCM은 서비스 프로세스 핸들을 쥐고 있어 **SCM이 끝을 알기 전에는 PID가 다시 쓰이지 않는다**고 봄 [추측] — 그래서 위험은 수집기 쪽 목록이 낡은 경우) | 판정 입력: 목록(시각 T0) {p: X, LocalSystem} → p 끝(이벤트 2) → p 시작(세션 0, 이벤트 1, 시각 T1) → 판정에 쓰는 목록이 T0의 것 → p의 연결(B 마커) ⇒ A 바이트에 0. 목록을 T1 뒤에 새로 찍어 p가 없으면 모름 +1. 긍정 전제: X가 계속 도는 동안 p의 연결은 A·B 모두에게 1(시스템 줄). 실제(✕): B의 S4U 작업이 서비스가 멈춘 직후 짧은 프로세스 500개로 마커 → A 바이트에 0 | 구현에 달림(목록 새로 고침 미정) | B2 ③·B6·B8·H9 |
| U16 | 중간 | **시작 계정 글자 꼴·종류**(K5): `LocalSystem`/`localSystem`, `NT AUTHORITY\LocalService`/`NT Authority\LocalService`/`LocalService`, `NT AUTHORITY\NetworkService`/…, `NT SERVICE\<이름>`, 빈 글자(사용자 서비스·드라이버), `.\계정`·`PC\계정`·`도메인\계정`·`계정@도메인`(사람 계정으로 도는 서비스 — 관리자 설정, 예: 데이터베이스 서버), 관리 서비스 계정 `도메인\gmsa$`. 대소문자 구분 비교면 시스템 서비스 19+16+4개가 모름(빠짐), 앞머리 비교(`starts_with("NT ")`·`contains("System")`)면 `NT SERVICE\..`이 아닌 것도 시스템이 될 수 있음. `QueryServiceConfigW` 거부(K5 — 일반 권한 1개) | 판정 함수: 위 각 꼴 → 시스템 3종·`NT SERVICE\*`는 대소문자 무시 정확 일치로 시스템, 빈 글자·사람 계정·`$` 계정·`LocalSystemX`·`NT AUTHORITY\LocalService2`·`NT SERVICEX\a`·앞뒤 공백 → 시스템 아님(D-U7대로 모름 또는 그 계정 몫 — 사람 계정이면 그 사람에게만). 설정 조회 거부 → 모름. 긍정 전제: 이 PC 실제 목록에서 시스템 3종으로 도는 서비스 PID의 연결은 시스템 줄로 감(0이 아님) | 구현에 달림 | B8·D-B3 |
| U17 | 중간 | **세션 0의 서비스 아닌 프로세스가 모두 모름**(K7 — 실제로 17개): Windows 업데이트 `MoUsoCoreWorker.exe`, `WmiPrvSE.exe`, `taskhostw.exe`, 드라이버 호스트 등. 목표("PC가 인터넷과 주고받는 모든 것" — 시스템 서비스 줄 포함, D2 (나))에서 업데이트 연결이 빠짐. 이를 메우려고 **부모가 서비스면 시스템**으로 보면 B4(서비스가 B 대신 만든 프로세스 — B의 S4U 작업의 `taskhostw`, B를 위해 DCOM이 띄운 `dllhost`)가 시스템이 됨. **이미지 이름**(`MoUsoCoreWorker.exe`)으로 보면 B가 같은 이름의 파일을 세션 0에서 돌릴 수 있으면 우회 | 판정 입력: 세션 0, 서비스 목록에 없는 PID r(부모 = 서비스 PID, 이미지 `taskhostw.exe`, 실제 계정 B) → r의 연결 ⇒ A 바이트에 0. 같은 r을 이미지 `C:\Users\B\x\MoUsoCoreWorker.exe`로 바꾼 판 ⇒ A 바이트에 0. D-U9대로 업데이트 연결을 어떻게 할지 정하고 "모름" 수로 보임(0으로 숨지 않음). 긍정 전제: 서비스 PID의 연결은 시스템 줄 1 | 막힘(모름 — 구조 그대로면) / 기능 빠짐 | B4·B8·D-B2·D2 |
| U18 | 중간 | **수집 뒤에 시작한 서비스**: 트리거 시작 서비스는 수시로 켜지고 꺼짐. 시작 이벤트(세션 0)가 올 때는 SCM이 아직 PID를 기록하지 않았을 수 있음 → 그때 한 번 보고 "모름"을 굳히면 그 서비스 줄이 끝까지 빠짐. 반대로 세션 0의 모르는 PID가 이벤트를 낼 때마다 목록을 다시 찍으면, B가 **요청 시 시작 서비스**를 계속 깨우거나(RPC·파이프 연결로 트리거) WMI 조회로 `WmiPrvSE`를 띄워 목록 찍기 폭주 | 판정 입력: 시작 이벤트 {s, 세션 0} 때 목록에 s 없음 → 200ms 뒤 목록에 s = 서비스 Y(LocalService) → s의 연결 ⇒ D-U8대로(추천이면 1초 안에 시스템 줄로 감, 그 전 연결은 모름으로 셈). 모르는 세션 0 PID의 이벤트 10,000개 → 목록 찍기 ≤ 정한 수(예: 초당 1번), 수집기 CPU 평균 2% 이하. 실제(✕): 트리거 서비스가 앱 연결 뒤 시작해 낸 연결이 시스템 줄로 보임 | 구현에 달림 | B19·N28 |
| U19 | 높음 | **시스템 서비스가 다른 사람 대신 한 연결**(B9 그대로 + 이 구조의 구체 목록): B의 `Start-BitsTransfer`(BITS — svchost LocalSystem), 스토어 앱 설치·업데이트(InstallService), 배달 최적화, WebDAV(WebClient — LocalService, 그 svchost의 DNS 이름도 시스템 줄), 인터넷 SMB 공유(PID 4 — 주소만), 프록시 자동 설정(WinHttpAutoProxySvc), 인쇄. **원격 데스크톱**: C가 원격으로 접속하면 TermService(NetworkService, 세션 0)의 연결에 **C가 접속한 상대 주소**가 시스템 줄로 모든 사용자에게. **가상 머신·WSL2·Windows 샌드박스·Docker**: B의 리눅스·가상 머신 안 연결은 NAT 뒤 커널(PID 4)·`vmmem`·`wslservice` 등 시스템 몫으로 잡힐 것으로 봄 [추측] → B의 WSL 안 브라우징 상대 주소가 A에게 | D-B4대로(추천 (가) — 보임). 이 구조의 확인: B 프로세스 자신(powershell·explorer·mstsc·wsl.exe)의 줄은 A 바이트에 0. 보고서·화면 안내 목록에 위 서비스 종류와 "원격 데스크톱 접속 주소, 가상 머신·WSL 연결은 모든 사용자에게 시스템 줄로 보일 수 있음"을 적음. 실제(✕): B가 WSL2에서 `curl http://192.0.2.77:9` → A 바이트에서 그 줄이 어떤 주인으로 나오는지 기록(판정 없이 [탐색]) | 안 막힘(D-B4 (가)로 받아들인 길) | B9·D-B4·D2 |
| U20 | 낮음 | **사람 계정으로 도는 서비스**: 관리자가 서비스를 `.\B`·도메인 계정으로 등록(데이터베이스·백업 프로그램). 세션 0이고 SCM 목록에 있음 | 판정 입력: 서비스 {Z, 시작 계정 `PC\B`, PID z, 세션 0} → z의 연결 ⇒ A 바이트에 0. D-U7대로 B에게 1이거나 모름. 긍정 전제: 시작 계정 `LocalSystem`인 같은 꼴은 시스템 줄 1 | 구현에 달림 | B8·U16 |
| U21 | 낮음 | **등록은 바뀌었는데 아직 재시작 전**: `QueryServiceConfigW`는 새 시작 계정을 주지만 실행 중인 프로세스는 옛 계정(C3과 같은 꼴, 관리자 조작). `LocalSystem` → `.\B`로 바꿨으면 B의 줄이 아직 시스템인 것은 문제 아님, 반대(`.\B` → `LocalSystem`, 재시작 전)면 B로 도는 프로세스가 시스템 몫 | 보고서 안내(관리자만 할 수 있는 조작). 판정 입력이 있다면: 같은 PID의 시작 계정이 수집 중 바뀜 → D-U8의 새로 고침 뒤에도 그 PID의 줄 결과가 바뀌지 않거나 모름 | 안 막힘(관리자 조작) | C3·B27 |

### 1-5. 자원·부수 노출

| # | 심각도 | 공격 | 기대(관찰할 수 있는 결과와 긍정 전제) | 지금 막히나 | 관련 |
|---|---|---|---|---|---|
| U22 | 중간 | **프로세스 대량 생성**: B가 쉬는 프로세스 수만 개를 띄움 → 처음 목록 버퍼가 커지고(일반 권한도 목록을 받음 — K1), 목록을 찍는 동안 수가 늘어 "버퍼 작음"이 되풀이됨, `MAX_PIDS`(16,384) 밖으로 **A의 오래된 프로세스가 먼저 밀려남**(목록에서 먼저 배운 것이 먼저 지워짐 — `route.rs` `learn`) → A의 줄이 모름(가용성, B7과 같은 꼴) | 판정 입력: 목록 30,000개(그중 A 100개를 앞에) → 배운 수 ≤ `MAX_PIDS`, A 100개의 연결은 D-U2 기준대로(모름으로 세도 됨, B에게 0). 실제 목록 함수: 버퍼 다시 잡기 ≤ 정한 횟수(예: 8), 목록 바이트 ≤ 정한 상한(예: 64MiB), 넘으면 그 시작을 "모름 많음"으로 알리고 계속. 작업 집합 증가 +16MiB 이하(B7 그대로) | 구현에 달림 | B7·N28 |
| U23 | 낮음 | **"계정 모름"·"놓침" 수가 옆길**: 두 수는 계정 정보 없이 모든 앱에 감(B14). 이 구조에서 모름의 대부분은 세션 0 비서비스(K7)와 남의 늦은 이벤트라, A의 세션 조회가 실패하는 동안(U11)에는 **A의 활동량이 B 화면의 모름 수로** 보임 | 보고서 안내(수만 감, 이름·주소 0). 판정 입력: A의 세션 조회 실패 중 A가 연결 100개 → B가 받은 바이트에 A 마커 0, 바뀌는 것은 `unowned` 수뿐(긍정 전제: 수가 늘어남) | 안 막힘(설계상 공개 수) | B14·D-B2 |
| U24 | 낮음 | **SID·사용자 이름이 줄로 샘**: 세션 사용자 이름·도메인·SID를 줄 칸(디버그 표시 등)에 넣으면 다른 사용자가 시스템 줄과 함께 받음(B10 꼴) | A·B가 받은 원 바이트에 `S-1-5-21-` 글자 0, 세션 사용자 이름 글자 0, `SessionID` 칸 0(B15 칸 목록 그대로). 긍정 전제: 같은 검사가 심은 `S-1-5-21-1-2-3-1001` 줄을 잡음 | 막힘(지금 `keep_fields`) | B10·B15 |

사례 수: 치명 0 / 높음 8(U1·U4·U5·U10·U12·U14·U15·U19 — U19는 D-B4 (가)로 받아들인 길이지만 셈에 넣음) / 중간 11(U2·U3·U6·U7·U9·U11·U13·U16·U17·U18·U22) / 낮음 5(U8·U20·U21·U23·U24). 합 24.

- 이전 사례와의 관계
  - **B2**(PID·세션으로 판정): ① runas로 A 세션에 띄운 B → **U1로 새어 나감(구조상)**. ② B의 시험 클라이언트(runas, A 세션) → 앱 신원은 토큰이라 A 줄을 받지 않음(U3 — 막힘). ③ B의 세션 0 예약 작업 → 서비스 목록에 없으면 모름(막힘), 낡은 목록·PID 재사용이면 시스템으로 샘(U15).
  - **B4**(만든 쪽 계정): 세션 번호는 만든 쪽이 아니라 **새 프로세스 토큰의 세션**이라 ② 예약 작업(B 세션에서 도는 것은 B, 세션 0은 모름) ③ 스토어 앱·COM(B 세션) ④ 로그온 직후 explorer(B 세션)는 맞게 B. ① runas는 U1. 부모로 메우면 다시 생김(U17).
  - **B5**(시작 전부터 있던 프로세스): 처음 목록으로 풀림. 남는 것은 목록과 ETW 사이의 틈(U4)과 목록 크기(U22).
  - **B6**(PID 재사용·순서·놓침): ⓐ·ⓒ·ⓓ는 그대로. ⓑ(끝 놓침)는 시작까지 놓치면 다시 열림(U5). 시계·해상도(U6).
  - **B8**(시스템 경계): 세션 0 = 시스템이 아니라 서비스 목록으로 보므로 B2 ③은 막힘. 대신 사용자 서비스(U14)·시작 계정 꼴(U16)·사람 계정 서비스(U20)가 새 경계. 세션 1 이상의 DWM·UMFD는 시스템이 아니라 세션 사용자 몫으로 바뀜(U2).
  - **B9**(서비스가 대신 한 연결): 그대로 남고, 원격 데스크톱 접속 주소·가상 머신/WSL이 더해짐(U19).
  - **N3**: U1·U10·U12·U14·U15·U19가 N3의 기대("B 토큰 클라이언트가 A의 연결 조회 → 0")에 직접 닿음.
  - **N30**: U5·U6.
  - **C24**(net3c): `LookupAccountNameW` 글자 0 기대와 부딪힘(U13·D-U6).

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-U1 | 같은 화면(세션)에서 **다른 계정으로 실행한 프로그램**(runas, UAC에 다른 관리자 암호)의 연결을 어떻게 하나(U1) | (가) 그 화면 주인 몫으로 받아들이고 보고서·화면에 안내 / (나) 세션 1 이상은 모두 "모름"(이 구조로는 토큰을 못 읽어 가릴 수 없음 — 사실상 내 프로그램 줄이 모두 사라짐) / (다) 계정 판정만 SYSTEM 권한의 작은 도우미에 맡김(토큰을 읽음 — 권한이 커짐) | (가) — 단 B2 ① 기대를 바꾸는 것이라 원래 기대·이유를 기록(O93)하고 보고서 결정 항목에 올림 | B가 A의 화면 앞에서 직접 암호를 넣어 띄운 프로그램이라, 그 창은 이미 A의 화면에 보입니다. 다른 방에서 로그인한 사용자의 기록(세션이 다름)은 여전히 막힙니다. (나)는 앱의 쓸모가 없어지고, (다)는 LOCAL SERVICE로 낮춘 이유(D4)를 되돌립니다 |
| D-U2 | 처음 목록과 이벤트의 **차례·시각**을 어떻게 맞추나(U4·U6) | (가) ETW를 먼저 켜고 목록을 찍음, 시작 이벤트로 이미 배운 PID는 목록이 덮지 않음, 비교는 같은 시계 / (나) 목록 먼저, 그 뒤 켬 / (다) 켜기 앞뒤로 목록을 두 번 찍어 두 목록의 같은 PID 생성 시각이 다르면 모름 | (가), 시각은 관리자 실측(ETW 머리 시각 해상도 — K12) 뒤 여유 폭을 정함 | (나)는 그 사이 끝나고 다시 쓰인 PID를 영영 모릅니다. (가)는 켠 뒤 생긴 프로세스는 모두 시작 이벤트가 있어 틈이 없습니다. 시계가 거칠면 짧은 프로그램의 첫 줄이 빠질 수 있어 실제로 재 봐야 합니다 |
| D-U3 | **이벤트를 놓친 뒤**(놓친 수 > 0) 옛 기억을 믿나(U5) | (가) 그대로 믿음 / (나) 놓침이 생기면 기억을 모두 버리고 목록을 다시 찍음(그 사이 줄은 모름) / (다) 놓침 뒤 정한 시간 동안 모든 줄을 모름 | (나) | 놓친 이벤트 중에 "끝"과 "시작"이 함께 있으면 B의 기억이 A의 새 프로그램에 붙습니다. B가 가짜 DNS 이벤트로 일부러 놓치게 할 수 있습니다(H1). 다시 찍는 비용은 한 번에 수 밀리초입니다 |
| D-U4 | 세션 → 사용자를 **얼마나 기억**하나(U10·U11) | (가) 세션 번호마다 처음 한 번 묻고 끝까지 기억 / (나) 세션 번호 + 그 세션의 로그온 시각을 함께 기억, "사용자 없음"은 기억하지 않음, 로그오프·새 로그온을 보면 버림 / (다) 이벤트마다 물음 | (나) | (가)는 번호가 다시 쓰이면 다른 사람에게 갑니다. (다)는 느려서 놓침을 부릅니다(U13). 로그온 시각까지 같아야 같은 세션으로 보면 번호 재사용을 가릴 수 있습니다 |
| D-U5 | 세션 사용자 **이름 → SID**를 어떻게 하나, 그리고 LOCAL SERVICE가 남의 세션 이름을 못 읽으면(U11·U12) | (가) `도메인\이름`으로만 찾고 결과 종류가 사용자(1)이며 `S-1-5-21-…` 꼴일 때만 그 계정, 아니면 모름. 못 읽으면 모름 / (나) 이름만으로 찾음 / (다) 관리자 실측에서 못 읽는다고 나오면 구조를 바꿈(다시 결정) | (가), 그리고 LOCAL SERVICE 세션 조회 관리자 실측을 NET-3d 앞에 | 이 PC에서 실제로 이름만 넣으면 사용자가 아니라 PC 이름 자체(도메인)의 번호가 나왔습니다(K4). 빈 이름은 오류도 아니었습니다. 틀린 번호가 나오면 내 줄이 사라지거나, 같은 이름의 다른 사람 몫이 됩니다. LOCAL SERVICE가 남의 세션 이름을 읽을 수 있는지는 아직 아무도 재지 않았습니다 — 못 읽으면 이 구조 전체가 "모름"이 됩니다 |
| D-U6 | `LookupAccountNameW`를 쓰면 C24("계정 이름 찾기 글자 0", 도메인 PC의 바깥 연결 0)와 부딪힘(U13) | (가) C24 기대를 "이 API는 있음, ETW 콜백 밖에서만, 결과는 기억, 바깥 연결은 도메인 PC의 DC만"으로 바꿈(원래 기대·이유 기록 — O93) / (나) 로컬 계정(도메인 = 이 PC)만 찾고 그 밖 도메인은 모름(바깥 연결 0 유지) | (가) | 회사 PC(도메인·Azure AD)에서도 자기 줄이 보여야 합니다. 바깥에 묻는 것은 DC 하나이고, 기억해 두면 세션마다 한 번입니다. 다만 C24를 바꾸는 것이라 기록과 재검토가 필요합니다 |
| D-U7 | 서비스 **시작 계정**을 어떻게 읽나(U14·U16·U20) | (가) 대소문자 무시 **정확 일치** 목록(`LocalSystem`, `NT AUTHORITY\LocalService`·`LocalService`, `NT AUTHORITY\NetworkService`·`NetworkService`, `NT SERVICE\<서비스 이름>`)만 시스템. 빈 글자·사용자 서비스(종류에 0x40)·그 밖은 모름 / (나) 그 밖의 사람 계정은 이름 → SID로 그 계정 몫 / (다) SCM 목록에 있으면 모두 시스템 | (가) | 이 PC에서 같은 계정이 네 가지 글자 꼴로 적혀 있었습니다(K5). 사용자 서비스는 빈 글자인데 실제로는 사용자 계정으로 돕니다(K6) — (다)면 다른 사람의 메일 동기화가 모두에게 보입니다. (나)는 드문 경우를 위해 실패 길을 늘립니다 |
| D-U8 | 서비스 목록을 **언제 새로** 보나(U15·U18) | (가) 수집 시작 때 한 번 / (나) 세션 0 새 프로세스의 시작 이벤트마다 그 PID만 확인(못 찾으면 1초 뒤 한 번 더), 전체 목록은 초당 1번 이하 / (다) 정한 주기(예 5초)마다 전체 | (나) | (가)는 낡은 목록으로 B의 프로세스가 시스템이 됩니다. (다)는 그 사이 틈이 남습니다. (나)는 새 프로세스에만 묻고 횟수를 묶어 폭주를 막습니다 |
| D-U9 | 세션 0의 **서비스 아닌 시스템 프로그램**(Windows 업데이트 작업자 등 — 이 PC 17개)(U17) | (가) 모름 그대로, 수로 보이고 보고서에 "업데이트 작업자 연결은 지금 안 보임" 안내 / (나) 부모가 서비스면 시스템 / (다) System32의 정해진 이미지 경로 목록이면 시스템 | (가) | (나)는 서비스가 다른 사람 대신 만든 프로그램(B4)을 시스템으로 만듭니다. (다)는 목록 관리가 끝이 없고 경로만으로는 누가 돌렸는지 모릅니다. 빠진 것을 숨기지 않고 수로 알리는 편이 정직합니다 |
| D-U10 | 세션 1 이상에서 SYSTEM으로 도는 프로그램(csrss·winlogon·dwm·그래픽 드라이버 도우미 등)(U2) | (가) 그 세션 사용자 몫(구조 그대로) — D-B3의 DWM·UMFD도 실제로는 세션 몫이 됨을 기록 / (나) 시스템 줄로 — 이 구조로는 가릴 길 없음 | (가) | 토큰을 못 읽어 둘 중 하나만 고를 수 있습니다. 세션 사용자 몫이면 다른 사람에게 안 보여 사생활 쪽으로 안전하고, 그 화면 사용자는 자기 화면의 프로그램을 봅니다 |
| D-U11 | 원격 데스크톱 접속 주소·가상 머신/WSL 연결(U19) | (가) D-B4 (가)에 넣어 안내 / (나) TermService·가상화 프로그램 줄의 상대 주소를 숨김 | (가), WSL2 실측은 [탐색]으로 | 목표는 "PC가 주고받는 모든 것"이고, 이 연결들이 누구 몫인지 Windows가 알려 주지 않습니다. 숨기기 목록은 끝이 없어 알리는 쪽을 추천합니다 |
| D-U12 | 앱 신원 SID가 세션 사용자와 다를 때(U3) | (가) 신원 그대로 — 앱 화면에 "이 계정의 프로그램 줄 0" 안내 / (나) 앱의 세션 번호로 대신 | (가) | (나)는 M6·B2에서 막은 길(세션·PID로 신원 대신)을 다시 엽니다 |
| D-U13 | OS에 묻는 일(세션·이름·서비스)을 **어느 스레드**에서 하나(U13) | (가) ETW 콜백 안에서 바로 / (나) 따로 둔 스레드가 묻고 결과를 기억, 콜백은 기억만 봄(모르면 모름으로 셈) | (나) | 콜백이 막히면 커널 버퍼가 넘쳐 놓침이 생기고, 놓침은 U5의 재료가 됩니다 |

## 3. 배정 요약

- NET-3d: U1~U24 전부(U1·U19는 결정대로 받아들이는 길이라 "안내 + 회귀 확인" 몫).
- 걸치는 것
  - 관리자 실측(NET-3d 앞 또는 안에서, 사용자 실행): LOCAL SERVICE 서비스가 다른 사용자 세션의 `WTSUserName`·`WTSDomainName`을 읽는지(U11·D-U5 — 못 읽으면 구조 재결정), Kernel-Process 시작 이벤트의 `SessionID`·`CreateTime`·`ProcessSequenceNumber` 실제 칸 이름·값(U7·K8), ETW 머리 시각 해상도와 생성 시각 차이(U6·K12), 사용자 서비스 인스턴스가 늘 사용자 세션에서 도는지(U14), WSL2 연결의 주인([탐색] — U19).
  - net3c C24: 기대 바꾸기(D-U6) — 재배정이 아니라 **기대 변경**이므로 O93대로 기록·재검토.
  - net3b B2 ①: 기대 바꾸기(D-U1) — O93대로.
- 사례 재배정: 없음.

### 일반 권한으로 자동 판정할 수 있는 것

- 판정 입력(가짜 목록·가짜 세션 조회·가짜 이름 조회·가짜 서비스 목록·이벤트 순서 주입)으로 ○: U1(구조상 결과 확인), U2, U3, U4, U5, U6, U7, U9, U10, U11, U12, U14, U15, U16, U17, U18, U20, U22, U23, U24.
- 일반 권한 실제 OS로 ○(일부): U12(이 PC에서 `LookupAccountNameW` 이름만·`PC\이름`·빈 이름 — K4가 실제 재현), U16(이 PC 실제 SCM 목록의 글자 꼴), U14(이 PC 사용자 서비스 인스턴스의 세션·빈 시작 계정 — 자기 것만), U22(실제 목록 함수의 버퍼·크기 상한), U7(`etw_decode`에 판 0~4 꼴 바이트).
- ✕(관리자·두 번째 사용자·서비스 등록): U1·U2·U10·U11·U14·U15·U19의 "실제" 부분, U8의 긍정 전제, U13의 도메인 PC.
- "없음"을 보는 검사마다 긍정 전제를 두었습니다(U1 B 자기 세션 마커, U3 시스템 줄, U4 오래된 A 프로세스, U5 놓침 없는 B, U7 SessionID "2", U9 시작 줄, U10 로그오프 없는 B, U11 사용자 생긴 세션, U12 같은 이름 두 계정 각각, U14 B 자신에게 1, U15 서비스 도는 동안 시스템 줄, U16 실제 시스템 서비스, U17 서비스 PID, U20 LocalSystem 꼴, U23 수가 늘어남, U24 심은 SID 글자).

## 4. 한계

- 관리자·LOCAL SERVICE·두 번째 사용자로는 실험하지 않았습니다. 다음은 [추측]입니다.
  - LOCAL SERVICE가 다른 사용자 세션의 사용자 이름을 읽을 수 있는지(K3 — 이 구조의 전제). 이 PC에 로그온한 사용자가 하나라 일반 권한으로도 남의 세션은 못 봤습니다.
  - 세션 번호가 다시 쓰이는지(K13), 빠른 사용자 전환·원격 데스크톱의 실제 흐름(U10·U11).
  - ETW 머리 시각 해상도(K12)와 Kernel-Process 칸 이름(K8).
  - 사용자 서비스 인스턴스가 다른 PC·판에서도 늘 사용자 세션에서 도는지(K6은 이 PC 9개).
  - 표준 사용자가 S4U(로그온 여부와 상관없이, 암호 저장 안 함) 예약 작업을 만들 수 있는지(U15의 재료).
  - SCM이 서비스 프로세스 핸들을 쥐고 있어 PID 재사용 전에 상태가 바뀐다는 것(U15).
  - WSL2·가상 머신 연결이 어느 PID로 잡히는지(U19).
  - Windows 11 "관리자 보호"의 숨은 관리자 계정(U3 ⓑ).
- `LookupAccountNameW` 실험(K4)은 이 PC(사용자 이름 = PC 이름, 로컬 계정)에서만 했습니다. 도메인·Azure AD 계정, 같은 이름 로컬·도메인 계정은 보지 않았습니다.
- 서비스 목록 실험(K5~K7)은 일반 권한입니다. LOCAL SERVICE의 `QueryServiceConfigW` 거부 수는 다를 수 있습니다.
- 도메인 PC·Mac·여러 사용자 동시 로그온은 보지 않았습니다.
- 구현이 생기면 U4·U5·U7·U9·U12·U14·U15를 코드와 대조해 다시 봐야 합니다. 특히 목록·ETW 켜기 차례, 놓침 뒤 처리, `SessionID`를 `keep_fields` 앞에서 읽는지, 이름 → SID 호출 꼴, 서비스 경로와 세션 경로의 순서입니다.
- 실험 스크립트는 커밋하지 않았습니다. 실측 근거로 인용하려면 작업자가 `[NET-3d] 실측` 커밋으로 남겨야 합니다(O55).
