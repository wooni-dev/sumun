# [NET-3c] 보안 사례 — 서비스로 실행(LOCAL SERVICE·SCM)·서비스 SID로 좁히기·특권·지난 세션 이름 기록

- 출처: 2026-11-30, 별도 컨텍스트 보안 검토 에이전트(O10·O59 — NET-3c는 새 입력(SCM의 ServiceMain 인자·제어 코드), 새 권한(서비스 계정·서비스 SID·특권), 새 바깥 출력(지난 세션 이름 기록 쓰기)을 만들어 사례를 새로 받음).
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net3b-cases.md`(전체), `docs/ai/net-cases.md`(N1·N13·N16·N19·N20·N22·N23·N38·N39·D4~D8 줄), `docs/ai/net3-cases.md`(M3·M15·M16·M19 줄), `src/collector_main.rs`, `src/core/collector.rs`, `src/core/pipe_server.rs`, `src/core/etw.rs`, `src/core/route.rs`, `Cargo.toml`·`tauri.conf.json`(설치 방식 줄).
  - 읽지 않은 것: progress.md, docs/for-me/ 전체, method-feedback.md, 커밋 본문, `test/` 폴더.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적고, 추천은 결정 표에만 둔다.
- net3b-cases의 B20·B25~B30·B32(ServiceMain 부분)는 다시 쓰지 않는다. 아래 사례는 그것을 **구체화·보강**한 것이고, 그대로 쓸 부분은 "B29 그대로"처럼 가리킨다.
- 실험 스크립트(일반 권한, PC 설정·레지스트리·서비스를 바꾸지 않음, 바깥 연결 없음. 커밋하지 않았다 — 근거로 인용하려면 작업자가 `[NET-3c] 실측` 커밋으로 남겨야 한다, O55):
  - `scripts/probe/net3c-review/net3c-probe.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3c-review\net3c-probe.ps1`
    - ① SCM 밖 `StartServiceCtrlDispatcherW`(별도 powershell 프로세스) ② (방법 결함 — 아래 J3 참고, 결과는 net3c-owner.ps1을 본다) ③ LOCAL SERVICE 서비스 67개의 `sc.exe sdshow`·`qsidtype`·`qprivs` 셈 ④ 기록 장소 후보 폴더·서비스 레지스트리 키의 ACL ⑤ 서비스 끄기 시간 레지스트리 값 ⑥ 릴리스 실행 파일의 DLL 이름·KnownDLLs·디버그 글자 ⑦ ETW 기본 보안 레지스트리 읽기 ⑧ `%TEMP%` 아래 새 폴더에서 정션·하드 링크·심볼릭 링크 만들기(끝에 지움) ⑨ 릴리스 수집기 직접 실행(환경 변수 준 판 포함) ⑩ `sc.exe showsid`(계산만) ⑪ 릴리스 실행 파일의 API 글자.
  - `scripts/probe/net3c-review/net3c-owner.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3c-review\net3c-owner.ps1`
    - 주인(owner)의 숨은 권한: `%TEMP%` 아래 파일과 임시 파이프 `\\.\pipe\sumun-net3c-owner-<무작위>-*`의 DACL에서 나를 뺀 뒤, 주인인 내가 이름으로 DACL을 다시 쓸 수 있는지, 그 뒤 같은 이름 인스턴스를 더할 수 있는지. OWNER RIGHTS(OW) ACE를 넣은 판과 비교. 만든 파일·파이프는 끝에 지우고 남은 수를 출력.
  - 출력 요지(원문 줄 그대로, 내 SID는 OWN으로 가림):
    ```
    1.dispatcher_outside_scm = ok=False err=1063 ms=0
    3.localservice_scm = AU_CR=7 AU_RP=3 IU_CR=50 IU_PC=0 IU_RP=10 IU_WP=1 privs_registered=58 sd_err=2 sid_none=0 sid_res=9 sid_unr=58 total=67
    3.example_sdshow[EventLog] = D:(A;;CCLCSWLOCRRC;;;AU)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;LCLO;;;AC)
    3.example_qprivs[EventLog] = ... PRIVILEGES:SeChangeNotifyPrivilege,:SeImpersonatePrivilege,:SeAuditPrivilege
    4.acl[C:\ProgramData] =  NT AUTHORITY\SYSTEM:(OI)(CI)(F) | BUILTIN\Administrators:(OI)(CI)(F) | CREATOR OWNER:(OI)(CI)(IO)(F) | BUILTIN\Users:(OI)(CI)(RX) | BUILTIN\Users:(CI)(WD,AD,WEA,WA)
    4.acl[C:\Program Files] =  ... BUILTIN\Users:(RX) | BUILTIN\Users:(OI)(CI)(IO)(GR,GE) | CREATOR OWNER:(OI)(CI)(IO)(F) ...
    4.programdata_sumun_exists = False
    4.regacl[HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Parameters] = O:SYG:SYD:AI(A;ID;KR;;;AU)(A;CIIOID;GR;;;AU)(A;ID;KR;;;SO)(A;CIIOID;GR;;;SO)(A;ID;KA;;;BA)(A;CIIOID;GA;;;BA)(A;ID;KA;;;SY)(A;CIIOID;GA;;;SY)
    5.WaitToKillServiceTimeout = 5000
    5.ServicesPipeTimeout = (없음 — 기본값)
    6.release_exe_time = 2026-11-30T20:06:21
    6.release_dll_not_knowndll = bcryptprimitives.dll,dbghelp.dll,ntdll.dll
    6.strings[--etw] release=0 debug=2
    6.strings[sumun-collector-dbg] release=0 debug=1
    6.strings[StartServiceCtrlDispatcher] release=0 debug=0
    7.etw_default_sd = ERR SecurityException Requested registry access is not allowed.
    8.junction = ok
    8.hardlink_own_file = ok
    8.hardlink_system_file = fail Access is denied.
    8.file_symlink = fail You do not have sufficient privilege to perform this operation.
    8.cleanup_left = False
    9.release_direct exit=2 ms=201 pipe_seen=0
    9.release_direct_env exit=2 ms=129
    10.showsid[sumun-collector] = SERVICE SID: S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887
    10.showsid[SUMUN-COLLECTOR] = SERVICE SID: S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887
    10.showsid[sumun-collector2] = SERVICE SID: S-1-5-80-2477142012-4261328225-404244848-3169865950-2534874079
    11.release_str[CreateProcessW] = 0   (LookupAccountSidW·LookupAccountNameW·WSAStartup·getaddrinfo·WinHttpOpen·InternetOpenW·MoveFileExW·RegSetValueExW·SetServiceStatus·AdjustTokenPrivileges·SetSecurityInfo도 0)
    11.release_str[CreateFileW] = 1
    11.release_str[ImpersonateNamedPipeClient] = 1
    11.release_str[RUST_BACKTRACE] = 3
    11.release_str[RUST_MIN_STACK] = 1
    --- net3c-owner.ps1 ---
    a/b.file_owner[noOW] set=0 generic_read=open_err=5 owner=wooni\wooni OWN owner_rewrite_handle=open_err=5 owner_rewrite_by_name=0 generic_read_after=open_ok
    a/b.file_owner[withOW] set=0 generic_read=open_err=5 owner=wooni\wooni OWN owner_rewrite_handle=open_err=5 owner_rewrite_by_name=5 generic_read_after=open_err=5
    c.pipe[outbound] createfile_rc=open_err=231 owner_rewrite_by_name=0 add_instance_after=True
    c.pipe_ow[outbound] owner_rewrite_by_name=5 add_instance_after=False
    c.pipe[duplex] createfile_rc=open_err=231 owner_rewrite_by_name=0 add_instance_after=True
    c.pipe_ow[duplex] owner_rewrite_by_name=5 add_instance_after=False
    d.icacls[C:\Windows\ServiceProfiles\LocalService] = ...: Access is denied.
    d.icacls[C:\Windows\Temp] = ...: Access is denied.
    cleanup_left = False pipes_left = 0
    ```
  - 정리: 남은 검토 파이프 0개, 남은 임시 폴더 0개(첫 판에서 OW 판 파일 하나가 `Remove-Item`으로 안 지워져 `[IO.File]::Delete`로 지움 — 스크립트를 고쳐 다시 돌린 판은 스스로 지움). 새 파일은 위 스크립트 둘뿐. 실행한 계정은 UAC로 걸러진 관리자 토큰(Administrators deny-only, Medium)이다.

## 0. 확인한 사실

| # | 사실 | 근거 |
|---|---|---|
| J1 | SCM이 띄우지 않은 프로세스가 `StartServiceCtrlDispatcherW`를 부르면 **바로(0ms) 1063**(ERROR_FAILED_SERVICE_CONTROLLER_CONNECT)으로 돌아옵니다. 기다림이 없어 "SCM 밖 실행 거부"를 빠르게 판정할 수 있습니다. SCM의 제어 통로를 일반 권한이 흉내 낼 수 있는지는 보지 않았습니다 | 실험 ① [확인됨]. 흉내 불가는 [추측] |
| J2 | **파일의 주인은 DACL에 자기 ACE가 없어도 이름으로 DACL을 다시 쓸 수 있습니다**(`SetNamedSecurityInfo` 0, 그 뒤 읽기 열림). OWNER RIGHTS ACE `(A;;RC;;;OW)`가 있으면 같은 일이 5로 막힙니다 | owner a·b [확인됨] |
| J3 | **파이프도 같습니다.** 나에게 ACE가 없는 `D:P(A;;FA;;;SY)` 파이프(나가기·양방향 모두)를 주인인 내가 이름으로 DACL을 다시 쓰고(0), 그 뒤 **같은 이름 인스턴스를 더할 수 있었습니다(True)** — M3·G3의 가로채기입니다. OW ACE가 있으면 다시 쓰기 5, 인스턴스 더하기 실패. 주의: `CreateFile`로 WRITE_DAC 핸들을 여는 방식은 주인이어도 5가 나와 "안전"으로 잘못 보입니다(CreateFile이 SYNCHRONIZE·읽기 속성 권한을 덧붙이기 때문으로 봄). 이 사례의 검사는 이름으로 DACL을 바꾸는 길로 해야 합니다 | owner c, probe ② [확인됨]. 원인(SYNCHRONIZE)은 [추측] |
| J4 | 이 PC의 LOCAL SERVICE 서비스 67개 중 **50개가 대화형 사용자(IU)에게, 7개가 인증된 사용자(AU)에게 사용자 정의 제어(CR — 제어 코드 128~255 보내기)를 줍니다.** 시작(RP)은 IU 10개, 멈춤(WP)은 IU 1개, 일시 정지(PC)는 0개. 58개가 필요한 특권 목록을 등록했고, 서비스 SID 종류는 UNRESTRICTED 58·RESTRICTED 9·NONE 0입니다. `sc create`의 기본 SD도 IU에 CR을 준다고 압니다 | 실험 ③ [확인됨]. 기본 SD는 [추측: MS 문서] |
| J5 | `C:\ProgramData`는 Users에게 **하위 폴더 만들기(CI)(WD,AD,WEA,WA)**를, CREATOR OWNER에게 전체를 상속합니다. 일반 사용자가 `C:\ProgramData\<이름>`을 먼저 만들면 그 폴더의 주인·전체 권한을 가집니다(설치 전 선점). 지금 `C:\ProgramData\sumun`은 없습니다. `C:\Program Files`는 Users 읽기·실행만. 서비스 레지스트리 키(`…\Services\EventLog\Parameters`)는 AU 읽기, SY·BA 전체, 주인 SY. LocalService 프로필 폴더와 `C:\Windows\Temp`의 ACL은 일반 권한으로 읽을 수 없었습니다 | 실험 ④, owner d [확인됨: ACL]. 실제 폴더 만들기는 하지 않음 |
| J6 | `WaitToKillServiceTimeout`은 5000ms입니다(끄기 때 서비스가 멈출 시간). `ServicesPipeTimeout`은 설정 없음(기본 30초로 앎) | 실험 ⑤ [확인됨]. 기본값은 [추측] |
| J7 | 지금 릴리스 수집기(2026-11-30 20:06 빌드)에는 `--etw`·`sumun-collector-dbg` 글자 0(디버그 2·1), 서비스 코드 글자(`StartServiceCtrlDispatcher`·`SetServiceStatus`) 0, 자식·바깥 연결·계정 이름 찾기·레지스트리 쓰기 API 글자 0, `CreateFileW` 1, `ImpersonateNamedPipeClient` 1입니다. 표준 라이브러리가 읽는 환경 변수 이름 `RUST_BACKTRACE`(3)·`RUST_MIN_STACK`(1)이 있습니다. 가져오는 DLL 중 KnownDLLs가 아닌 것은 `dbghelp.dll`·`bcryptprimitives.dll`(·ntdll)입니다 — 실행 파일 폴더에 같은 이름을 둘 수 있으면 먼저 읽힐 수 있습니다 | 실험 ⑥·⑪ [확인됨]. 폴더 우선 적재는 [추측: MS DLL 검색 순서] |
| J8 | ETW 기본 보안(`WMI\Security\0811c1af-…`)은 일반 권한으로 읽을 수 없습니다. 그래서 LOCAL SERVICE 이웃이 남의 세션을 멈추거나 바꿀 수 있는지(B17)는 이 PC에서 확인하지 못했습니다 | 실험 ⑦ [확인됨: 읽기 거부] |
| J9 | 일반 사용자는 **정션(디렉터리 연결)을 만들 수 있고**, 자기 파일의 하드 링크도 만들 수 있습니다. 시스템 파일(hosts)의 하드 링크는 거부, 파일 심볼릭 링크는 특권 없음으로 거부됩니다 | 실험 ⑧ [확인됨] |
| J10 | 릴리스 수집기를 인자 없이 직접 실행하면 지금은 201ms 안에 종료 코드 2, 그 동안 `\\.\pipe\sumun-collector` 0번. `RUST_MIN_STACK=1`·`RUST_BACKTRACE=full`·`SUMUN_DEBUG=1`을 주어도 129ms, 2입니다. 다만 지금의 2는 "인자 거부·원천 없음"과 같은 번호라 **SCM 밖이라서 거부된 것인지 구별할 수 없습니다** | 실험 ⑨ [확인됨], `src/collector_main.rs:5`·`:22` |
| J11 | 서비스 SID는 이름의 대소문자와 상관없이 같습니다(`sumun-collector` = `SUMUN-COLLECTOR` = `S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887`). 이름이 한 글자만 달라도(`sumun-collector2`) 완전히 다른 SID입니다 | 실험 ⑩ [확인됨] |
| J12 | 지금 코드: `pipe_sddl()`은 **토큰 사용자 SID**에 FA를 주고(`src/core/pipe_server.rs:141`~`:143`) SDDL에 주인(`O:`)·OW ACE가 없습니다 — 서비스로 돌면 FA는 S-1-5-19, 주인은 토큰 기본 주인입니다. ETW 세션 이름은 **메모리(`made`)에만** 남습니다(`src/core/etw.rs:337`·`:353`) — 프로세스가 죽으면 잊습니다. 허브의 `life` 잠금은 `lock().unwrap()`이라(`src/core/collector.rs:360`·`:415`·`:474`) 원천 `start` 안에서 패닉하면 잠금이 오염되고 다음 연결 처리 스레드도 패닉합니다. 그래도 주 스레드는 3600초 잠들기를 되풀이합니다(`src/collector_main.rs:42`~`:44`) | [확인됨: 코드 읽기]. 오염 뒤 실제 동작은 [추측] |
| J13 | LOCAL SERVICE 서비스 토큰의 기본 주인(TokenOwner)은 S-1-5-19로 압니다. 그러면 서비스가 만든 파이프·파일·프로세스 개체의 주인이 S-1-5-19가 되고, J2·J3에 따라 **같은 계정의 이웃 서비스(H6 — 34개) 모두가 그 개체의 DACL을 다시 쓸 수 있습니다** — DACL에서 S-1-5-19를 빼도 소용없습니다. 서비스 SID가 있는 토큰의 기본 DACL·기본 주인이 어떻게 바뀌는지는 모릅니다 | [추측: MS 문서 — 관리자 실측 필요]. 주인 규칙 자체는 J2·J3 [확인됨] |

## 1. 사례 표

심각도는 net-cases 기준을 따릅니다. 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우, 높음은 다른 사용자·악성 프로그램·같은 계정 이웃 서비스가 기록을 읽거나 꾸미거나 수집을 멈추는 경우, 중간은 오표시·자원·남는 것, 낮음은 그 밖입니다.

"자동" 열: ○ = 일반 권한 자동 테스트로 재현, △ = 일부만(판정 함수 단위는 ○, 실제 서비스는 ✕), ✕ = 관리자·실제 서비스 등록·다른 계정이 필요(사용자 실측).

"서비스 SID" = `S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887`(J11). "LS 시험 프로세스" = 관리자가 만든 LOCAL SERVICE 예약 작업(NET-1b와 같은 방법)이나 시험용 LOCAL SERVICE 서비스 — 같은 계정 이웃 흉내.

"가짜 제어기" = 자동 테스트에서 실제 ETW·SCM·토큰 대신 쓰는 시험 자리(세션 목록·멈춤 호출 기록, 토큰 사실, 기록 저장소). 지금 코드에는 이 자리가 없습니다(J12). 자동 판정(○)은 이 자리가 있어야 합니다 — 어떻게 둘지는 작업자가 정합니다.

### 1-1. SCM 밖 실행·시작 순서(B28 보강)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C1 | 중간 | **SCM 밖에서 직접 실행**(B28 구체화): 일반 사용자·관리자가 릴리스 `sumun-collector.exe`를 더블 클릭·명령줄·작업 스케줄러로 실행. "서비스가 아니면 콘솔 모드로" 같은 대체 경로가 있으면 일반 사용자는 릴리스 이름 선점(N1), 관리자는 서비스 보호 없는 수집. 지금은 종료 코드 2가 인자 거부와 같아 **어느 길로 거부됐는지 테스트가 구별하지 못함**(J10) | 인자 0개 직접 실행 → 3초 안에 끝, 종료 코드 = 정한 "SCM 아님" 번호(인자 거부 번호 2와 **다름**), 실행 동안 100ms마다 본 `\\.\pipe\sumun-collector` 0번, 새로 만든 스레드로 파이프·ETW·기록 일을 하지 않음(아래 C25 순서). 환경 변수 `RUST_MIN_STACK=1`·`RUST_BACKTRACE=full`·`SUMUN_*`·`USERNAME=LOCAL SERVICE`·`USERDOMAIN=NT AUTHORITY`를 준 판도 같은 번호. 긍정 전제: 릴리스 바이트에 `StartServiceCtrlDispatcherW` 글자 1 이상(서비스 진입이 실제로 있음 — 지금 0, J7). 관리자 실행 → 같은 번호이고 sumun 세션 0(✕) | 일반 ○ / 관리자 ✕ | B28·N1·M16 | NET-3c |
| C25 | 중간 | **시작 순서**: 확인(C2~C5) 전에 파이프를 열거나, 기록을 읽어 세션을 멈추거나, 기록을 쓰면 — 잘못 등록된(B27) 수집기나 SCM 밖 실행도 남의 세션을 멈추고(C14) 이름을 잠깐 쥠(N1). 시작이 오래 걸리면 SCM이 시작 실패(1053)로 봄 | 가짜 제어기에서 호출 차례: 디스패처 연결 → 계정·SID·특권·인자 확인 → 기록 정리 → 파이프. 확인이 하나라도 실패하면 기록 읽기·쓰기·세션 멈춤·파이프 만들기 호출 **각 0번**(긍정 전제: 확인이 통과한 판에서는 각 1번 이상). RUNNING 보고는 디스패처 연결 뒤 1초 안(ETW는 앱이 붙을 때만 — D5). START_PENDING 동안 온 STOP도 받음(C7) | ○(가짜 제어기) / 실제 ✕ | B27·D-B10·N1 | NET-3c |

### 1-2. 등록 설정 스스로 확인(B27·D-B10 구체화)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C2 | 높음 | **계정·서비스 SID 확인 표**: 설치기 실수·옛 판·관리자가 손으로 고친 등록. 다른 이름으로 같은 실행 파일 등록(J11 — SID가 완전히 다름). 서비스 SID가 있지만 꺼진(deny-only) 그룹 | 토큰 사실을 넣는 판정 함수(또는 가짜 제어기)에서: ⓐ 토큰 사용자 S-1-5-18(SYSTEM) ⓑ S-1-5-20 ⓒ 사람 계정 `S-1-5-21-…-1001` ⓓ 토큰 사용자 = 서비스 SID(가상 계정 `NT SERVICE\sumun-collector`) ⓔ S-1-5-19 + 서비스 SID 그룹 없음(종류 NONE) ⓕ S-1-5-19 + `sumun-collector2`의 SID(`S-1-5-80-2477142012-…`) ⓖ S-1-5-19 + 서비스 SID가 SE_GROUP_USE_FOR_DENY_ONLY(0x10)이거나 ENABLED(0x4) 아님 ⓗ S-1-5-19 + 서비스 SID + 제한 토큰(RESTRICTED 종류 — 제한 SID 있음) → ⓐ~ⓖ 모두 **거부(정한 번호)**, ⓗ는 D-C1대로. 긍정 전제 ⓘ S-1-5-19 + 서비스 SID(ENABLED·ENABLED_BY_DEFAULT·MANDATORY) + 허용 특권만 + 인자 없음 → 허용. SID 비교는 정규형으로(`s-1-5-80-…` 소문자, `S-1-5-80-04165…` 앞 0, 끝 공백 → 다름). 실제(✕): ⓐ·ⓔ·ⓕ로 등록해 시작 → 5초 안에 STOPPED, WIN32_EXIT_CODE 1066 + SERVICE_EXIT_CODE 정한 번호, 파이프 이름 0, sumun 세션 0. ⓘ로 등록 → RUNNING | ○(판정) / 실제 ✕ | B27·D-B10·D-B7·N19 | NET-3c(등록 쪽 NET-5) |
| C3 | 높음 | **확인 값의 출처를 속임**: 판정에 남이 바꿀 수 있는 값을 쓰면 우회됨 — 환경 변수(`USERNAME`·`USERDOMAIN`·`USERPROFILE`·`SUMUN_*`), 명령줄 첫 글자(argv[0] — 부르는 쪽 마음대로), 실행 파일 경로(복사본), 부모 PID = services.exe(PID 재사용 H9·부모 꾸미기), 세션 번호 0(남의 예약 작업도 0 — B2), 무결성 System(LS 이웃도 System), `QueryServiceConfig` 결과만(등록은 바뀌었는데 아직 재시작 전이면 토큰과 다름). 또 **LS 이웃이 수집기 토큰을 복제**해(C11) 서비스 SID가 든 프로세스를 만들면 토큰 확인도 통과함 | 판정 함수의 입력은 토큰 사실(사용자·그룹과 속성·특권·제한 여부)·ServiceMain 인자·디스패처 결과뿐 — 같은 토큰 사실에 환경 변수·argv[0]·작업 폴더·부모 PID를 바꾼 판은 결과가 같음(○, C1의 환경 변수 판과 함께). 등록 설정과 토큰이 다르면 토큰을 따름(예: 등록은 LocalService인데 토큰은 SYSTEM → 거부). 토큰 복제 우회는 C11의 기대로 막혔는지 봄(✕) | ○ / 복제 ✕ | B27·B2·H9 | NET-3c |
| C4 | 높음 | **특권 확인**(B26 구체화): 등록에 필요한 특권 목록이 빠지거나 더 들어감(NET-5 실수, J4처럼 흔히 SeImpersonate를 둠). **"있지만 꺼짐"(disabled) 특권도 프로세스가 스스로 켤 수 있어** 있는 것과 같음 | 판정 함수: ⓐ LocalService 기본 목록(SeAssignPrimaryToken·SeAudit·SeChangeNotify·SeCreateGlobal·SeImpersonate·SeIncreaseQuota·SeSystemtime·SeTimeZone 등 [추측]) → 거부 ⓑ SeChangeNotify만 → 허용(긍정 전제) ⓒ SeChangeNotify + SeImpersonate(꺼짐) → 거부 ⓓ 목록에 없는 이름(`SeFooPrivilege`)이 있음 → 거부 ⓔ 허용 목록은 D-C10대로. 실제(✕): 서비스 토큰 특권 = 허용 목록과 정확히 같음(B26 그대로), 그 상태에서 ETW 세션 시작·앱 신원 판정(Identification)이 됨(B26 긍정 전제 그대로) | ○(판정) / 실제 ✕ | B26·D-B8·N19·H17 | NET-3c(목록 등록은 NET-5) |
| C5 | 중간 | **ServiceMain 인자**(B32 ServiceMain 구체화): `sc start sumun-collector --etw`처럼 시작할 때 준 인자. 등록 SD가 대화형 사용자에게 시작(RP)을 주면(J4 — 67개 중 10개가 그렇게 함) 일반 사용자 입력이 됨. 명령줄 쪽(ImagePath 인자)은 B32·M16 그대로 | 인자 판정 함수: `["sumun-collector"]`·`["SUMUN-COLLECTOR"]`(J11 — 같은 서비스) → 허용(긍정 전제). `["sumun-collector","--etw"]`, `["sumun-collector",""]`, `["sumun-collector","--pipe=\\.\pipe\x"]`, argc 0(빈 목록), argv[0] = `sumun-collector2`, 인자 1,000개, 32,767자 인자 1개, NUL·제어 문자 든 인자 → 거부(정한 번호), 1초 안, 패닉 0. 어떤 인자도 동작을 바꾸지 않음(디버그 전용 인자도 ServiceMain으로는 0). 실제(✕): 관리자 `sc start sumun-collector --etw` → 5초 안에 STOPPED + 정한 번호, 파이프·세션 0 | ○ / 실제 ✕ | B32·M16·N13·D6 | NET-3c(SD는 NET-5) |

### 1-3. 서비스 제어 코드(B29 보강)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C6 | 중간 | **사용자 정의 제어와 모르는 제어**: 기본 SD에서는 대화형·인증된 사용자가 제어 128~255를 보낼 수 있음(J4 — 67개 중 57개). 즉 제어 처리기는 **일반 사용자가 두드리는 입력**. 받지 않겠다고 한 제어(PAUSE 등)는 SCM이 막지만, INTERROGATE·사용자 정의는 늘 옴 | 제어 판정 표(함수): 1 STOP → 멈춤, 5 SHUTDOWN → 멈춤, 15 PRESHUTDOWN → D-C3대로, 4 INTERROGATE → 상태만 다시 알림. 2 PAUSE, 3 CONTINUE, 6 PARAMCHANGE, 7~10 NETBIND*, 11 DEVICEEVENT, 12 HARDWAREPROFILECHANGE, 13 POWEREVENT, 14 SESSIONCHANGE, 16 TIMECHANGE, 32 TRIGGEREVENT, 64·65 LOWRESOURCES, 128, 200, 255, 256, 0, 0xFFFFFFFF → 상태 변화 0, 돌려주는 값 = 정한 값(예: 120 ERROR_CALL_NOT_IMPLEMENTED), 패닉 0. 알리는 받는 제어(dwControlsAccepted) = STOP·SHUTDOWN(·D-C3)만, PAUSE_CONTINUE 비트 0. 실제(✕): 일반 사용자 `sc control sumun-collector 200`을 10초에 1,000번 → 상태 RUNNING·PID 그대로, 붙은 앱이 마커 줄을 2초 안에 받음, 수집기 CPU 평균 2% 이하. `sc pause` → 1052(받지 않는 제어) | ○(표) / 실제 ✕ | B29·N16 | NET-3c(SD는 NET-5 — D-C2) |
| C7 | 중간 | **멈춤·끄기의 시간과 차례**(B29 그대로 + 구체화): 처리기가 허브 잠금을 기다리면(원천 `start`가 오래 걸림 — 같은 `life` 잠금, J12) SCM 처리기 시간 제한에 걸림. 끄기 때 주어진 시간은 5초(J6). 시작 도중(START_PENDING, 기록 정리 중), `StartTraceW`는 됐고 `EnableTraceEx2` 전, 멈춤 두 번, STOP과 SHUTDOWN이 겹침, 연결·끊기 폭주(B19) 중 멈춤 | 가짜 원천이 `start`에서 10초 잠든 동안 STOP → 처리기가 100ms 안에 돌아옴(○). 가짜 제어기에서 위 각 차례 뒤: 남은 가짜 세션 0, 기록에 살아 있는 세션 이름 0, STOPPED 보고 시점에 파이프 인스턴스 0(○). 실제(✕): `sc stop` → STOP_PENDING을 알리고 5초 안에 STOPPED(B29 그대로), STOPPED 보고 시점에 sumun 세션 0, 보고 뒤 2초 안에 프로세스 끝 | ○(가짜) / 실제 ✕ | B29·B19·N22·M15 | NET-3c |
| C8 | 중간 | **세션 멈춤 실패·늦은 응답**: `ControlTrace(STOP)`이 실패하거나(권한·이미 없음·남이 이미 멈춤) `ProcessTrace` 스레드가 돌아오지 않음 | 가짜 제어기의 STOP이 실패 → 그 이름이 기록에 **남음**, 서비스는 그래도 5초 안에 STOPPED(멈춤 실패로 끝없이 기다리지 않음). 다음 시작에서 그 이름을 다시 멈춤(긍정 전제: 이번에는 성공 → 기록에서 빠짐). 이미 없는 이름(4201 류) → 기록에서 빠짐, 오류로 세지 않음 | ○(가짜) / 실제 ✕ | B20·D-B5·D-B6 | NET-3c |

### 1-4. 파이프·프로세스를 서비스 SID로 좁히기(B25 보강)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C9 | 높음 | **파이프 SDDL 글자**(B25 ⓐ 구체화): 지금은 토큰 사용자 SID에 FA(J12) → 서비스에서는 S-1-5-19 = 이웃 34개(H6). 서비스 SID를 넣는 함수가 잘못된 SID 글자를 받으면 SDDL이 깨지거나 ACE가 끼어듦(`S-1-5-80-1)(A;;FA;;;WD`). 서비스 SID를 못 찾을 때 토큰 사용자로 **물러나면** 원래대로 열림 | 서비스 SID를 받는 SDDL 함수: 서비스 SID → `D:P`로 시작, `(A;;FA;;;SY)`·`(A;;FA;;;S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887)`·`(A;;0x120189;;;IU)` 정확히 1번씩, 무결성 `(ML;;NWNRNX;;;ME)`. S-1-5-19·`LS`·S-1-5-20·`NS`·`AU`·`BU`·`WD`·`IU`의 ACE 중 GA·GW·FA·0x4(FILE_APPEND_DATA)·WD·WO 든 것 0개. 입력 `S-1-5-19`·`S-1-5-18`·`S-1-1-0`·빈 글자·`S-1-5-80-`·`S-1-5-80-1)(A;;FA;;;WD`·끝 공백 → 오류(SDDL 없음). 토큰에 서비스 SID가 없으면 파이프를 만들지 않음(토큰 사용자로 물러남 0 — C2 ⓔ와 함께). 금지 ACE 검사기의 긍정 전제: `(A;;FA;;;LS)`·`(A;;0x4;;;AU)`를 심은 판을 검사기가 잡음(O86 변이 확인). 실제(✕): 서비스로 뜬 파이프의 `GetSecurityInfo` SDDL이 위와 같음 | ○ / 실제 ✕ | B25·M3·N2·D-B7 | NET-3c |
| C10 | 높음 | **주인의 숨은 권한**(새 사례 — J2·J3·J13): 개체 주인은 DACL과 상관없이 DACL을 다시 쓸 수 있음. 파이프 주인이 S-1-5-19면 LS 이웃 누구나 ① 이름으로 DACL을 다시 써서 ② 같은 이름 인스턴스를 더해 앱 연결을 가로챔 — **C9의 SDDL이 완벽해도** 뚫림. 같은 일이 기록 파일·폴더(C12)·프로세스(C11)에도 | 서비스로 뜬 파이프의 주인(O:)이 SY·BA·서비스 SID 중 하나이거나, DACL에 OW ACE가 있고 그 ACE에 WD·WO 없음(○: SDDL 글자 — 주인 또는 OW가 SDDL 함수 출력에 들어 있음). 실제(✕): LS 시험 프로세스가 `SetNamedSecurityInfo(\\.\pipe\sumun-collector, DACL)` → 5, 그 뒤 같은 이름 `CreateNamedPipe` → 5(긍정 전제: 같은 시험 프로세스가 **자기** 주인 파이프에는 다시 쓰기 0 — J3처럼). **검사 방법 주의**: `CreateFile`로 WRITE_DAC 핸들을 열어 보는 검사는 주인이어도 5가 나와 눈먼 검사가 됨(J3) — 이름으로 바꾸는 길로 봐야 함 | △ / 실제 ✕ | B25·M3·G3 | NET-3c |
| C11 | 높음 | **프로세스·스레드·토큰 개체**(B25 ⓑ 구체화): LS 이웃이 수집기 프로세스를 열어 메모리(모든 계정 줄) 읽기·코드 넣기. 또는 주인 권한(C10)으로 프로세스 DACL을 다시 씀. 또는 수집기 **토큰을 복제**해(이웃에게는 SeAssignPrimaryToken·SeImpersonate가 있음 — H17) 서비스 SID가 든 프로세스를 만들어 파이프 FA를 얻고 C2 확인도 통과 | LS 시험 프로세스에서: `OpenProcess(수집기)`를 PROCESS_VM_READ(0x10)·VM_WRITE(0x20)·VM_OPERATION(0x8)·CREATE_THREAD(0x2)·DUP_HANDLE(0x40)·CREATE_PROCESS(0x80)·SET_INFORMATION(0x200)·QUERY_INFORMATION(0x400)·WRITE_DAC·WRITE_OWNER로 각각 → 5. `SetNamedSecurityInfo`/`SetSecurityInfo`로 수집기 프로세스 DACL 바꾸기 → 5. 수집기 스레드 THREAD_SET_CONTEXT·THREAD_IMPERSONATE → 5. 수집기 토큰 TOKEN_DUPLICATE(0x2)·ASSIGN_PRIMARY(0x1)·IMPERSONATE(0x4) → 5. 긍정 전제: 같은 시험 프로세스가 자기 프로세스는 열 수 있음, 앱(대화형 사용자)은 D7 확인에 필요한 PROCESS_QUERY_LIMITED_INFORMATION(0x1000)으로 열 수 있음(NET-4와 맞춤). 판정 함수가 있다면 프로세스 SDDL 글자에 S-1-5-19·AU·IU·BU·WD의 위 권한 0(○) | △ / 실제 ✕ | B25·H17·D7 | NET-3c(앱 쪽 확인 NET-4) |

### 1-5. 지난 세션 이름 기록(D-B5 (다)·D-B6 (가)·B20)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C12 | 높음 | **기록 장소의 권한**: D-B5 (다)는 "수집기만 쓸 수 있는 곳"이 전제. 후보마다 구멍 — LocalService 프로필(`C:\Windows\ServiceProfiles\LocalService\…`)은 이웃 34개와 같은 계정이 씀(H6). `C:\ProgramData`는 일반 사용자가 하위 폴더를 만들 수 있음(J5). `C:\Program Files`는 서비스가 쓰려면 실행 파일 폴더에 쓰기를 열어야 함(실행 파일·DLL 바꿔치기 — J7). 서비스가 만든 파일의 주인이 S-1-5-19면 C10과 같은 구멍 | 최종 장소(D-C4)의 실효 권한: 쓰기·덧붙이기·지우기·이름 바꾸기·WRITE_DAC·WRITE_OWNER(레지스트리면 KEY_SET_VALUE·KEY_CREATE_SUB_KEY·WRITE_DAC·WRITE_OWNER)를 가진 주체 ⊆ {SY, BA, 서비스 SID}. S-1-5-19·IU·AU·BU·Users·WD·상속되는 CREATOR OWNER 0. 주인 ∈ {SY, BA, 서비스 SID} 또는 OW ACE(C10). 실제(✕): LS 시험 프로세스와 일반 사용자가 기록에 쓰기·만들기·지우기·이름 바꾸기·이름으로 DACL 바꾸기 → 각각 5. 긍정 전제: 서비스는 씀. SDDL 글자를 받는 검사 함수가 있다면 ○ | △ / 실제 ✕ | D-B5·H6·N38 | NET-3c(장소 만들기·ACL은 NET-5) |
| C13 | 높음 | **선점된 폴더·링크**: 설치 전(또는 제거 뒤) 일반 사용자가 기록 폴더 자리를 먼저 만들어 주인이 됨(J5), 그 자리에 **정션**을 둠(일반 사용자도 만듦 — J9) → 서비스가 공격자가 고른 곳에 쓰거나(LOCAL SERVICE·서비스 SID 권한으로 임의 쓰기) 공격자가 쓴 내용을 읽음(C14). 기록 파일 자리에 하드 링크(자기 파일은 됨 — J9)·심볼릭 링크(LS에는 특권 없음 [추측])·마운트 지점. 확인과 열기 사이에 바꿔치기(TOCTOU) | 일반 권한 임시 폴더 시험(○): 기록 폴더가 ⓐ 정션 ⓑ 기록 파일이 하드 링크(링크 수 2) ⓒ 기록 파일 자리가 폴더 ⓓ 확인 직후 폴더를 정션으로 바꿈 → 링크 대상 파일의 바이트·수정 시각이 그대로, 대상 폴더 새 파일 0, 그 기록에서 읽은 이름으로 멈춤 호출 0, 상태는 D-C5대로. 실제(✕): 일반 사용자가 설치 전에 기록 폴더 자리를 만들어 둠 → 설치 뒤 그 폴더의 주인·ACL이 C12 기대대로이거나 서비스가 그 폴더를 쓰지 않음(쓴 바이트 0) | ○(임시 폴더) / 실제 ✕ | D-B5·N22 | NET-3c(설치 때 자리 확인은 NET-5) |
| C14 | 높음 | **기록 내용 = 수집기가 멈출 세션 이름**(새 입력): 내용을 꾸밀 수 있으면 수집기가 LOCAL SERVICE 권한으로 남의 세션을 멈춤(N23 — 그 권한 범위는 J8로 모름). 디버그·릴리스 기록이 섞임(B22) | 기록 → 멈출 이름 목록 함수(○), 릴리스 기준: `sumun-collector-1234-0a1b2c3d` → 그 이름(긍정 전제). 다음은 **빈 목록**: `sumun-collector-dbg-1234-0a1b2c3d`(디버그 이름 — 릴리스는 안 멈춤, 디버그는 반대로 릴리스 이름을 안 멈춤), `EventLog-System`, `NT Kernel Logger`, `Circular Kernel Context Logger`, `DiagLog`, 대문자 `SUMUN-COLLECTOR-1234-0A1B2C3D`(`trace_name`은 소문자 16진 — `src/core/route.rs:146`~`:148`), PID 칸 숫자 아님·11자리 이상·`+` 앞붙음, 꼬리 7자·9자 16진, 앞뒤 공백·탭, 중간 NUL(`…0a1b2c3d\0EventLog-System`), UTF-16 인코딩·BOM(정한 형식이 아니면). 여러 줄 `…0a1b2c3d\nEventLog-System` → 앞 이름만. 같은 이름 둘 → 1번. 올바른 이름 10,000줄 → 정한 상한(D-C6)까지만, 나머지는 셈. 가짜 제어기: 목록에 있고 실제로 있는 세션만 STOP 1번씩, 목록 밖 세션 STOP 0번 | ○ | D-B5·B16·B22·N23 | NET-3c |
| C15 | 중간 | **크기·망가짐**: 4GiB(성긴 파일)·상한+1바이트·이름 중간에서 잘림·임의 바이트·다른 프로세스가 잠근 파일(공유 위반)·0바이트·기록 자리가 폴더 | 각 경우(○, 임시 폴더): 읽는 바이트 ≤ 정한 상한, 100ms 안, 작업 집합 증가 +1MiB 이하, 패닉 0, 멈춤 호출 0(망가진 기록은 믿지 않음), 망가짐을 정한 상태 칸에 셈, 다음 쓰기는 새 내용으로(D-C5와 맞춤). 잘린 마지막 줄은 버림(앞의 온전한 줄은 C14대로) | ○ | D-B5·N28 | NET-3c |
| C16 | 높음 | **쓰는 차례·원자성**(D-B5 핵심): 세션을 시작한 **뒤에** 이름을 적으면, 그 사이에 죽을 때(B11 중단, `taskkill /F`, 끄기 5초 초과 — J6) 아무도 모르는 세션이 남음(B20 그대로 남음). 쓰는 도중 죽으면 기록이 반쪽 → 다음 시작에서 못 읽어 못 치움. 멈춤 성공 전에 이름을 지우면 같은 문제 | 가짜 제어기·가짜 저장소(○): ⓐ 가짜 `StartTrace`가 불리는 순간 저장소에 그 이름이 이미 있음(쓰기 확정 뒤) ⓑ 저장소 쓰기가 실패하면 `StartTrace` 0번(D-C5) ⓒ STOP 성공 뒤에만 이름이 빠짐, 실패면 남음(C8) ⓓ 쓰기 단계마다 끊어 본 판(임시 파일 쓰기 중·바꾸기 직전·직후): 남은 기록 = 옛 내용 전부 또는 새 내용 전부, 반쪽 0, 남은 임시 파일 ≤ 1이고 다음 시작에서 0. 실제(✕): 앱이 붙은 직후 관리자 `taskkill /F` → 다시 시작(수동 또는 NET-5 재시작) 뒤 5초 안에 sumun 릴리스 앞머리 세션 0(B20 그대로), 죽어 있던 동안의 마커 0 | ○(가짜) / 실제 ✕ | B20·D-B5·D-B6·H14 | NET-3c(재시작 설정 NET-5) |
| C17 | 중간 | **정리 범위**: 시작할 때 sumun 앞머리 세션을 **모두** 멈추면 남의 세션(B16 ⓐ — 같은 앞머리로 이웃이 만든 것)·디버그 세션(B22)·지금 도는 다른 수집기 판을 멈춤(N23) | 가짜 제어기 세션 {기록된 `sumun-collector-100-aaaaaaaa`, 기록 안 된 `sumun-collector-999-deadbeef`, `sumun-collector-dbg-5-01234567`, `EventLog-System`} → 시작 정리 뒤 기록된 것만 없어짐, 나머지 셋은 STOP 호출 0·그대로(긍정 전제: 기록된 것은 정리 전에 있었고 STOP 1번). 실제(✕): 관리자가 서비스 시작 전 `sumun-collector-1-00000000` 세션을 다른 공급자로 만들어 둠 → 시작 전후로 그 세션의 공급자 목록·상태 같음 | ○(가짜) / 실제 ✕ | B16·B22·N23 | NET-3c |
| C18 | 낮음 | **기록된 이름을 남이 다시 씀**: 남이 우리 세션을 멈춘 뒤(B17) 기록에 이름이 남은 사이, ETW 권한 있는 이웃이 **같은 이름**으로 세션을 만들면 다음 시작에서 우리가 그것을 멈춤. 피해는 우리 이름을 흉내 낸 세션뿐 | D-C7대로. 추천대로면 정리 대상은 이름만으로 정하고, 보고서에 "우리 이름을 쓴 남의 세션은 멈출 수 있음"을 적음. 기록된 이름이 아닌 세션은 C17대로 0 | ✕ | B16·B17 | NET-3c |
| C19 | 중간 | **기록을 쓸 수 없음·없는 폴더**: 폴더가 지워짐(관리자·부분 제거), 권한 거부, 디스크 가득. 서비스가 폴더를 **스스로 만들면** ProgramData 같은 곳에서는 상속 ACL(Users 읽기·만들기 — J5)로 생김 | 임시 폴더 시험(○): 폴더 없음 → 만든 폴더 0, D-C5대로(추천이면 세션 시작 0, 붙은 앱이 `start_failed_line` 류 고정 줄을 2초 안에 받음, 수집기는 계속 RUNNING). 쓰기 거부(자기 임시 폴더에 쓰기 거부 ACE) → 같음. 다시 쓸 수 있게 되면 다음 앱 연결에서 시작(긍정 전제) | ○ | D-B5·N38 | NET-3c |
| C20 | 높음 | **이 단위의 디버그 시험 경로가 릴리스로 샘**(B32 그대로 + NET-3c 몫): 시험을 위해 두는 기록 장소 바꾸기, 가짜 SCM·가짜 제어기·"서비스 흉내" 진입, 확인 건너뛰기, 특권 확인 끄기가 릴리스에서 인자·ServiceMain 인자·환경 변수로 켜짐 → C2~C4·C12가 무력해짐 | 릴리스 실행 파일 바이트에 그 인자·진입 이름 글자 0(긍정 전제: 디버그에는 있음 — J7 방식). 릴리스에 그 인자를 주면 3초 안에 종료 코드 ≠0이고 파이프 0. 디버그 기록 장소 ≠ 릴리스 기록 장소(서로의 기록을 읽지 않음), 디버그 정리는 릴리스 앞머리를 멈추지 않음(C14). 디버그 빌드에도 "확인 건너뛰기"를 둔다면 그 판은 릴리스 파이프 이름을 열지 않음(M19) | ○ | B32·M16·M19·N13·D8 | NET-3c |

### 1-6. 충돌·패닉·반쯤 살아 있음

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C21 | 중간 | **일하는 스레드만 죽고 서비스는 RUNNING**: 원천 `start`의 패닉이 허브 `life` 잠금을 오염시키면 연결 받는 스레드도 다음 연결에서 패닉하고, 파이프 인스턴스는 남은 채 아무도 받지 않음. 주 스레드는 잠들기만 해서 SCM은 RUNNING으로 봄 → 다시 시작(D-B6)도, 시작 정리(C16)도 일어나지 않음. 그 사이 ETW 세션이 돌고 있으면 PC 전체 기록을 커널에 계속 담음(N39) | D-C8대로. 추천대로면 디버그 시험 원천이 `start`에서 패닉 → 5초 안에 프로세스 끝(종료 코드 ≠0), 그 파이프 이름 0, 붙어 있던 클라이언트 읽기 EOF(○ — 디버그 수집기를 시험 원천으로). 연결 처리·쓰기·상태 스레드에서 패닉해도 같음. 실제(✕): 그 뒤 SCM 재시작(NET-5)과 C16 정리로 5초 안에 sumun 세션 0 | ○(디버그) / 실제 ✕ | B20·H14·N39 | NET-3c(재시작 NET-5) |
| C22 | 중간 | **처리기·ServiceMain 패닉**: 시스템이 부르는 함수(제어 처리기·ServiceMain·ETW 콜백) 밖으로 패닉이 풀리면 프로세스가 즉시 중단(세션 남음 — H14) | 위 함수들 안의 패닉은 그 함수 안에서 끝나거나 D-C8의 "프로세스 끝"으로 이어짐(정의되지 않은 동작 0). 실제(✕): 중단 뒤 다시 시작하면 C16대로 정리. 충돌 덤프는 B31 그대로 | △ / 실제 ✕ | B31·H14 | NET-3c(덤프 설정 NET-5) |
| C23 | 낮음 | **표준 라이브러리가 읽는 환경 변수·DLL**: 릴리스에도 `RUST_BACKTRACE`·`RUST_MIN_STACK`이 있음(J7). `RUST_MIN_STACK`을 아주 크게 주면 스레드 만들기가 실패해 패닉(C21), `RUST_BACKTRACE`는 패닉 때 `dbghelp.dll`(KnownDLLs 아님 — J7)을 적재. 서비스 환경 변수는 관리자만 바꿈(시스템 환경·서비스 `Environment` 값), 직접 실행은 C1에서 거부 | 직접 실행에 `RUST_MIN_STACK=1`·`RUST_MIN_STACK=99999999999`·`RUST_BACKTRACE=full`을 준 판 → C1과 같은 종료 코드, 3초 안, 파이프 0(○ — 지금도 2, J10). 설치 폴더에 IU·AU·BU·S-1-5-19 쓰기 0(NET-5 — 지금 설정은 perMachine `C:\Program Files`, J5) | ○ / 설치 ✕ | B32·N16 | NET-3c + NET-5 |

### 1-7. 자식·바깥 연결·새 파일(B30 보강)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| C24 | 중간 | **서비스가 다른 일을 함**(B30 그대로 + 구체화): NET-3c에서 새로 생기는 쓰기는 기록뿐이어야 함. 서비스 확인에 계정 이름 찾기(`LookupAccountSid` — 도메인이면 DC에 물음)를 쓰면 바깥 연결이 생김. 서비스 코드가 자식 프로세스(`sc.exe`·`whoami` 등으로 확인)를 띄움 | 릴리스 실행 파일 글자: `CreateProcessW`·`ShellExecute`·`WSAStartup`·`getaddrinfo`·`WinHttpOpen`·`InternetOpenW`·`LookupAccountSidW`·`LookupAccountNameW` 0(지금 모두 0 — J7, 긍정 전제: 같은 검사가 `ImpersonateNamedPipeClient` 1을 셈). 레지스트리 쓰기 API 글자(`RegSetValueExW` 등)는 D-C4가 레지스트리일 때만 있음. 실제(✕): 10분 동안 새 파일은 기록(과 쓰는 동안의 임시 하나)뿐, LocalService 프로필·`C:\ProgramData`·`C:\Windows\Temp`에 그 밖 새 파일 0, 수집기 PID가 부모인 프로세스 0, 창 0, 듣는 포트 0(B30 그대로) | ○(글자) / 실제 ✕ | B30·N20·N38 | NET-3c |
| C26 | 낮음 | **거부 뒤 다시 시작 고리**: 확인 실패(C2)를 비정상 끝처럼 하면 SCM 실패 동작(D-B6·NET-5)이 끝없이 다시 띄움 — 그때마다 시작 정리·기록 쓰기 | D-C9대로. 추천대로면 확인 실패 = STOPPED + 1066 + 정한 번호. 실제(✕): 잘못 등록(C2 ⓐ) + 실패 시 재시작 등록 상태로 60초 동안 프로세스 시작 수 ≤ 1(또는 NET-5가 정한 횟수) | ✕ | B27·D-B6 | NET-3c + NET-5 |

사례 수: 치명 0 / 높음 11(C2·C3·C4·C9·C10·C11·C12·C13·C14·C16·C20) / 중간 12(C1·C5·C6·C7·C8·C15·C17·C19·C21·C22·C24·C25) / 낮음 3(C18·C23·C26). 합 26.

- 이전 사례와의 관계
  - B25 → C9(ⓐ SDDL)·C10(새 — 주인 권한)·C11(ⓑ 프로세스·토큰). B25 ⓒ(이웃이 세션 제어)는 B17 그대로(J8로 확인 못함).
  - B26 → C4(판정 함수·꺼진 특권). 실제 특권 목록 확인은 B26 그대로.
  - B27 → C2·C3·C25·C26. B28 → C1. B29 → C6·C7·C8. B30 → C24. B32(ServiceMain) → C5·C20.
  - B20 → C8·C14~C19·C21. D-B5 (다)의 "수집기만 쓸 수 있는 곳" → C12·C13.

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-C1 | 토큰이 RESTRICTED 서비스 SID(쓰기까지 제한된 토큰)이면 어떻게 하나(C2 ⓗ) | (가) 거부 — D-B7 (가)대로 UNRESTRICTED만 / (나) 허용 | (가), 관리자 실측에서 RESTRICTED로 ETW·파이프가 되면 그때 바꿈 | 등록이 기대와 다르다는 신호입니다. 지금 시험한 적 없는 상태로 도는 것보다 멈추고 알리는 편이 원인 찾기가 쉽습니다 |
| D-C2 | 서비스 SD(누가 서비스에 무엇을 할 수 있나)에서 대화형·인증된 사용자의 **사용자 정의 제어(CR)**를 빼나(C6) | (가) 뺌 — 제어는 SY·BA만, 사용자는 상태 조회만 / (나) Windows 기본 그대로(사용자가 128~255 제어를 보냄), 수집기는 무시 | (가) | 쓰지 않는 문은 닫는 편이 안전합니다. 이 PC의 LOCAL SERVICE 서비스 대부분이 이 문을 열어 두었습니다(J4) — 기본값이 열려 있다는 뜻이라 NET-5가 일부러 닫아야 합니다. 수집기도 무시하게 두면 두 겹입니다 |
| D-C3 | 끄기 전 알림(PRESHUTDOWN)을 받나(C6·C7) | (가) SHUTDOWN만 / (나) PRESHUTDOWN도 | (가) | 끄기 시간은 5초입니다(J6). 실시간 세션은 다시 켜면 사라지는 것으로 압니다 [추측] — 시간을 더 받아 할 일이 없습니다. 받는 제어가 적을수록 시험할 것도 적습니다 |
| D-C4 | 지난 세션 이름을 **어디에** 적나(C12·C13) | (가) `C:\ProgramData\sumun\collector\` — 설치기가 만들고 상속을 끊은 DACL(SY·BA 전체, 서비스 SID 수정), 주인 BA. 자리가 이미 있으면 설치기가 거부하거나 지우고 다시 만듦 / (나) 서비스 레지스트리 키 아래 값(`HKLM\SYSTEM\CurrentControlSet\Services\sumun-collector\Parameters`) — 설치기가 그 키에만 서비스 SID 값 쓰기를 줌 / (다) LocalService 프로필 폴더 / (라) 설치 폴더(`C:\Program Files\sumun\`) 아래 | (나) | (다)는 같은 계정 이웃 34개가 씁니다(D-B5 조건 위반). (라)는 실행 파일 옆에 쓰기를 열어 실행 파일·DLL 바꿔치기 길이 생깁니다(J7). (가)는 되지만 폴더 선점·정션·하드 링크·파일 주인(C10·C13)을 모두 막아야 합니다. (나)는 일반 사용자가 레지스트리 키를 미리 만들 수 없고(서비스 키는 관리자만 — J5), 링크·큰 파일 문제가 거의 없고, 값 하나 쓰기는 반쪽이 남지 않으며, 서비스를 지우면 같이 지워집니다. 대신 "레지스트리 쓰기 0"(C24)의 기대가 "그 값만"으로 바뀝니다 |
| D-C5 | 기록을 쓸 수 없을 때 ETW 세션을 시작하나(C16 ⓑ·C19) | (가) 시작하지 않음 — 앱에 "시작 못함" 고정 줄 / (나) 시작하고 메모리에만 기억 | (가) | (나)로 시작한 뒤 수집기가 죽으면 아무도 모르는 세션이 PC 전체 기록을 계속 담습니다(B20). 기록 못 함은 드문 고장이라 보이게 멈추는 편이 낫습니다 |
| D-C6 | 기록에 적는 이름 수의 상한과 넘칠 때(C14) | (가) 상한(예: 16), 꽉 차면 새 세션 시작 안 함(D-C5와 같은 처리) / (나) 오래된 이름부터 버림 | (가) | 버린 이름의 세션은 영영 치울 수 없습니다. 멈춤이 16번 연속 실패하는 상황이면 이미 고장이므로 새로 만들지 않는 편이 안전합니다 |
| D-C7 | 기록된 이름의 세션을 멈추기 전에 "우리 것"인지 더 확인하나(C18) | (가) 이름만(D-B5 (다) 그대로) / (나) 켜진 공급자 목록까지 확인 | (가) | 우리 이름을 흉내 낸 세션은 그 이름을 쓴 쪽 책임이고, 피해는 그 세션뿐입니다(낮음). (나)는 확인할 길이 복잡하고 그 확인 자체가 새 실패 길이 됩니다 |
| D-C8 | 일하는 스레드에서 패닉이 나면(C21·C22) | (가) 프로세스 전체를 끝냄(종료 코드 ≠0) → SCM 다시 시작 + 시작 정리 / (나) 그 스레드만 다시 띄움 / (다) 지금처럼 둠 | (가) | 반쯤 살아 있는 서비스는 "RUNNING인데 아무것도 안 하고 세션은 남은" 가장 알아채기 어려운 상태입니다. 깨끗이 죽고 다시 시작하면 시작 정리(D-B6)가 남은 세션을 치웁니다. 어떻게 끝낼지는 작업자가 정합니다 |
| D-C9 | 확인 실패(C2~C5) 때 SCM에 무엇을 알리나(C26) | (가) STOPPED + 1066(서비스 고유 오류) + 정한 번호 — 다시 시작 대상 아님 / (나) 비정상 끝(다시 시작됨) | (가) | 등록이 틀린 것은 다시 띄워도 고쳐지지 않습니다. 정한 번호가 있으면 `sc query`로 사용자·설치기가 원인을 봅니다 |
| D-C10 | 허용 특권 목록(C4) | (가) SeChangeNotifyPrivilege만 / (나) (가) + SeCreateGlobalPrivilege 등 필요하다고 보이는 것 | (가)로 시작, 관리자 실측에서 ETW 시작·앱 신원 판정이 안 되면 그 특권만 더함 | 적을수록 결함이 생겨도 할 수 있는 일이 적습니다. 무엇이 꼭 필요한지는 실제 서비스로만 알 수 있으니 실측으로 늘립니다(B26 긍정 전제) |

## 3. 배정 요약

- NET-3c: C1~C26 전부(아래 걸치는 것은 NET-3c 몫이 실행 파일 쪽).
- 걸치는 것
  - NET-5(등록·설치): C2·C4의 등록 값(계정·서비스 SID 종류·필요한 특권), C5·C6의 서비스 SD(D-C2), C12·C13의 기록 장소 만들기와 ACL·선점 확인(D-C4), C16·C21의 실패 시 재시작, C22의 덤프 설정(B31), C23의 설치 폴더 ACL, C26의 실패 동작.
  - NET-4(앱): C11 긍정 전제 — 앱이 서비스 프로세스를 PROCESS_QUERY_LIMITED_INFORMATION으로 열어 D7 확인을 할 수 있어야 함.
- 사례 재배정: 없음(B20·B25~B30·B32 ServiceMain을 구체화만 함). C10(주인 권한)은 새 사례이며 B25와 같은 NET-3c로 둠.

### 일반 권한으로 자동 판정할 수 있는 것

- 전부 ○: C14(기록 → 이름 함수), C15(임시 폴더의 큰·망가진 파일), C19(임시 폴더의 없는 폴더·쓰기 거부), C20(릴리스 글자·인자).
- 판정 함수·가짜 제어기로 ○, 실제는 ✕: C2(계정·SID 표), C3(환경 변수·argv[0] 바꾼 판), C4(특권 표), C5(인자 표), C6(제어 표), C7(처리기 100ms·차례), C8(멈춤 실패), C9(SDDL 함수·변이 검사), C16(쓰는 차례·원자성), C17(정리 범위), C25(시작 순서).
- 일반 권한 실행으로 ○: C1(릴리스 직접 실행 — 종료 코드·파이프·환경 변수 판), C13(임시 폴더의 정션·하드 링크 — 일반 사용자가 만들 수 있음, J9), C21(디버그 수집기 + 패닉하는 시험 원천), C23(환경 변수 판), C24(릴리스 API 글자).
- △(글자만 ○): C10(SDDL에 주인 또는 OW), C11(프로세스 SDDL을 함수로 만든다면), C12(ACL 글자 검사 함수), C22.
- ✕만: C18, C26. 그리고 각 사례의 "실제" 부분 — 관리자 등록·LS 시험 프로세스·`sc stop`/`sc control`·`taskkill`이 필요(사용자 실측, NET-5 이후 또는 관리자 실측 단위).
- "없음"을 보는 검사마다 긍정 전제를 함께 두었습니다(C1 `StartServiceCtrlDispatcherW` 글자, C9 심은 금지 ACE, C10 자기 파이프 다시 쓰기, C11 자기 프로세스·앱의 조회 열기, C14 올바른 이름, C17 기록된 세션 STOP 1번, C24 `ImpersonateNamedPipeClient` 1).

## 4. 한계

- 관리자·LOCAL SERVICE·실제 서비스로는 실험하지 않았습니다. 다음은 [추측]이며 관리자 실측이 필요합니다.
  - LOCAL SERVICE 서비스 토큰의 기본 주인·기본 DACL, 서비스 SID가 있을 때 그것이 어떻게 바뀌는지(J13 — C10·C11·C12의 위험 크기가 여기에 달림)
  - LS 이웃이 수집기 프로세스·토큰을 실제로 열 수 있는지(C11)
  - LocalService 기본 특권 목록(C4 ⓐ), 특권을 줄인 뒤 ETW 시작·식별 수준 흉내 내기가 되는지(B26 긍정 전제)
  - ETW 세션 제어 권한이 LOCAL SERVICE에 어디까지 있는지(J8 — C14·C18·B17의 피해 범위)
  - `sc create`의 기본 서비스 SD(J4는 기존 서비스들을 셈), PRESHUTDOWN·끄기 때 실시간 세션이 남는지(D-C3), 빠른 시작(하이브리드 끄기)에서 서비스·세션이 어떻게 되는지
  - SCM 제어 통로를 일반 권한이 흉내 낼 수 있는지(J1)
- 주인 권한 실험(J2·J3)은 **같은 사용자, 내 파일·파이프**로 했습니다. LS 이웃이 수집기의 파이프에 같은 일을 할 수 있는지는 수집기 파이프의 실제 주인(J13)에 달렸습니다.
- `C:\ProgramData` 하위 폴더 선점은 ACL만 읽었고 실제로 만들지 않았습니다(시스템 폴더를 바꾸지 않으려고). LocalService 프로필·`C:\Windows\Temp`의 ACL은 읽지 못했습니다.
- `CreateFile` 핸들로 WRITE_DAC를 여는 검사가 주인에게도 5를 내는 원인(SYNCHRONIZE)은 확인하지 않았습니다. 확실한 것은 "그 방식으로는 주인 권한을 판정할 수 없다"는 것뿐입니다. `net3c-probe.ps1`의 ②는 이 방식이라 결과를 쓰지 않습니다.
- 릴리스 실행 파일 글자 검사(J7)는 ASCII 문자열 셈이라 이름을 다른 꼴(UTF-16·순서 번호 가져오기·동적 적재)로 쓰면 놓칩니다. 지금 빌드(2026-11-30 20:06) 기준이고 NET-3c 구현 뒤 다시 봐야 합니다.
- 도메인 PC·여러 사용자 동시 로그온·Mac은 보지 않았습니다. 이 PC 한 대의 서비스 수(J4)는 PC마다 다릅니다.
- 구현이 생기면 C2·C9·C10·C14·C16·C21을 코드와 대조해 다시 봐야 합니다. 특히 확인 순서, SDDL의 주인·OW, 기록의 쓰는 차례, 패닉 처리입니다.
- 실험 스크립트 두 개는 커밋하지 않았습니다. 실측 근거로 인용하려면 작업자가 `[NET-3c] 실측` 커밋으로 남겨야 합니다(O55).
