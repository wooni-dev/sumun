# [NET-3b·NET-3c] 보안 사례 — 실제 ETW 수집·다른 계정 줄 거르기·계정마다 상한·서비스로 실행

- 출처: 2026-11-30, 별도 컨텍스트 보안 검토 에이전트(O10·O59 — NET-3b는 새 입력(ETW 이벤트 바이트)·새 바깥 출력(다른 계정 거르기)·새 실행 방식(서비스)을 만들어 사례를 새로 받음). 아래 본문(`## 0.`부터)은 검토자 응답 그대로다(문서 머리 줄만 이 문서 꼴로 고침).
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net-cases.md`, `docs/ai/net3-cases.md`, `src/core/collector.rs`, `src/core/pipe_server.rs`, `src/collector_main.rs`, `src/core/netconn.rs`, `src/core/single.rs`, `Cargo.toml`, `scripts/probe/net0-etw.ps1`(앞 60줄), `net1-etw.ps1`, `net1-fake-writer.ps1`, `net1b-localservice.ps1`(관리자 스크립트는 읽기만, 실행 안 함). 작업자가 옮긴 관리자 실측 요약 ①~⑤.
  - 읽지 않은 것: progress.md, docs/for-me/ 전체, method-feedback.md, 다른 `*-cases.md`, 커밋 본문.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만, 추천은 결정 표에만.
- 실험 스크립트(일반 권한, PC 설정·레지스트리·서비스 바꾸지 않음, 바깥 연결 없음 — `[NET-3b] 실측` 커밋으로 남김, O55):
  - `scripts/probe/net3b-review/net3b-probe.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3b-review\net3b-probe.ps1`
    - ① 공급자 GUID 등록만 시도(EventRegister, 쓰지 않고 바로 해제) ② 한 방향 파이프에서 서버가 읽지 않고 클라이언트 신원을 아는지(SQOS 넷) ③ 내 프로세스의 보안 설명자 ④ 계정별 서비스 수와 LOCAL SERVICE 서비스 SID 종류 ⑤ `sc.exe showsid sumun-collector`(계산만, 등록 안 함) ⑥ 짧은 프로세스 300개의 PID 재사용 ⑦ 일반 권한 `logman query -ets`와 특권 이름. 임시 파이프 `\\.\pipe\sumun-net3b-review-<무작위>-<사례>`는 바로 닫음.
  - `scripts/probe/net3b-review/net3b-wts.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3b-review\net3b-wts.ps1`
    - `WTSEnumerateProcessesExW`가 일반 권한에서 다른 계정 프로세스의 SID를 주는지 종류별로 셈(SID 값은 내지 않음).
  - 출력 요지(원문 줄 그대로, 내 SID는 OWN·로그온 SID는 LOGON_SID로 가림):
    ```
    1.register[Kernel-Process] ok=False err=Access is denied
    1.register[DNS-Client] ok=True enabled_by_some_session_now=True
    1.register[Kernel-Network] ok=False err=Access is denied
    2.outbound_identity[default] connect_lasterr=535 client_pid_ok=True pid_is_self=True session_ok=True session=20 impersonate_ok=False imp_err=1368 open_thread_token_err=0 token_user=- imp_level=-999
    2.outbound_identity[anonymous] ... impersonate_ok=True imp_err=0 open_thread_token_err=1347 token_user=- imp_level=-999
    2.outbound_identity[identification] ... impersonate_ok=True imp_err=0 open_thread_token_err=0 token_user=OWN imp_level=1
    2.outbound_identity[impersonation] ... impersonate_ok=True imp_err=0 open_thread_token_err=0 token_user=OWN imp_level=2
    3.own_process_sd = D:(A;;0x1fffff;;;OWN)(A;;0x1fffff;;;SY)(A;;0x121411;;;LOGON_SID)S:AI(ML;;NWNR;;;ME)
    4.services_by_account[NT AUTHORITY\LocalService] total=67 running=34
    4.services_by_account[LocalSystem] total=167 running=72
    4.services_by_account[NT Authority\NetworkService] total=21 running=8
    4.localservice_running_sidtype[UNRESTRICTED] = 30
    4.localservice_running_sidtype[RESTRICTED] = 4
    4.localservice_running_processes=33 processes_hosting_2plus_services=1
    5.showsid = SERVICE SID: S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887 | STATUS: Inactive
    6.pid_reuse spawned=300 distinct=295 reused=5 min_spawns_between_reuse=210
    7.logman_query_ets_lines=5 exit=0
    7.own_privileges = SeShutdownPrivilege,SeChangeNotifyPrivilege,SeUndockPrivilege,SeIncreaseWorkingSetPrivilege,SeTimeZonePrivilege
    cleanup.remaining_review_pipes = 0
    8.wts_enum err=0 processes=228
    8.wts_sid_kind[NULL] = 130
    8.wts_sid_kind[OWN] = 98
    8.session0_processes_of_OWN = 0
    ```
  - 정리: 남은 검토 파이프 0개, 띄운 `cmd.exe` 300개 모두 끝남, 새 파일은 위 스크립트 둘뿐. 서비스 SID는 이름에서 계산되는 값이라 PC마다 같아 그대로 적음.

## 0. 확인한 사실

| # | 사실 | 근거 |
|---|---|---|
| H1 | 일반 권한 프로그램은 **Kernel-Process** GUID를 등록하지 못합니다(Access is denied). 그래서 가짜 프로세스 시작·끝 이벤트를 쓸 수 없습니다. Kernel-Network도 거부됩니다(NET-1 ② 재현). DNS-Client는 등록되고, 지금 이 PC의 어떤 세션이 이미 켜 두었습니다(IsEnabled True). 관리자·LOCAL SERVICE 프로세스도 Kernel-Process를 등록할 수 없는지는 모릅니다 | 실험 1 [확인됨]. 높은 권한의 경우는 [추측] |
| H2 | **한 방향(outbound) 파이프에서 SQOS를 주지 않은 클라이언트(기본 열기)는 서버가 `ImpersonateNamedPipeClient`로 신원을 볼 수 없습니다(오류 1368: 읽기 전에는 흉내 내기 불가).** 서버는 이 파이프에서 읽을 수 없습니다. 클라이언트가 SQOS Identification·Impersonation을 명시하면 읽지 않아도 흉내 내기가 되고, 토큰 사용자 = OWN, 수준 1·2입니다. Anonymous로 열면 흉내 내기 호출은 성공하지만 토큰 열기가 1347로 실패합니다(신원 없음) | 실험 2 [확인됨] |
| H3 | `GetNamedPipeClientSessionId`·`GetNamedPipeClientProcessId`는 SQOS와 상관없이 값을 줍니다. 쓰기 쉬운 판정 길이지만 계정을 판정하는 값은 아닙니다(M6, B2) | 실험 2 [확인됨] |
| H4 | 일반 사용자 프로세스의 DACL은 OWN 전체, SYSTEM 전체, LOGON_SID 0x121411이고 무결성 표지는 Medium NWNR입니다. **LOCAL SERVICE·인증된 사용자 ACE는 없습니다.** 그래서 LOCAL SERVICE 수집기가 사용자 프로세스를 열어 토큰(계정)을 읽을 수 없을 것으로 봅니다 | 실험 3 [확인됨: DACL]. 실제 열기 실패는 [추측] |
| H5 | 일반 권한 `WTSEnumerateProcessesEx`는 228개 중 자기 프로세스 98개에만 SID를 주고 130개는 NULL입니다. 프로세스를 열지 않는 목록 API도 남의 계정을 알려 주지 않습니다. LOCAL SERVICE로 불러도 같을 것으로 봅니다 | 실험 8 [확인됨]. LOCAL SERVICE에서는 [추측] |
| H6 | 이 PC에는 LOCAL SERVICE 서비스가 67개 있고, 34개가 33개 프로세스에서 돕니다. 실행 중인 것의 서비스 SID 종류는 UNRESTRICTED 30, RESTRICTED 4입니다. **같은 계정(S-1-5-19)을 쓰는 이웃 프로세스가 수십 개**입니다 | 실험 4 [확인됨] |
| H7 | 지금 `pipe_sddl()`은 **토큰 사용자(TokenUser)** SID에 FA(인스턴스 추가·권한 바꾸기 포함)를 줍니다. LOCAL SERVICE로 돌면 그 값은 S-1-5-19이고, 그러면 LOCAL SERVICE 이웃 모두가 FA를 받습니다. 서비스 SID(S-1-5-80-…)는 토큰 사용자가 아니라 그룹으로 들어갑니다 | `src/core/pipe_server.rs:101`~`:133` [확인됨: 코드]. LOCAL SERVICE 토큰 사용자 = S-1-5-19는 [추측: MS 문서] |
| H8 | `sumun-collector`의 서비스 SID는 이름만으로 계산됩니다(`S-1-5-80-4165368911-…`, 등록 전 Inactive). 누구나 값을 알 수 있지만 토큰에 넣는 것은 SCM뿐입니다 | 실험 5 [확인됨]. 토큰에 넣는 주체는 [추측: MS 문서] |
| H9 | 짧은 프로세스 300개 중 PID 5개가 다시 쓰였습니다(가장 짧은 간격은 210번 띄운 뒤). PID 재사용은 실제로 흔합니다 | 실험 6 [확인됨] |
| H10 | 일반 사용자에게는 SeImpersonatePrivilege가 없습니다. 그런데도 SQOS가 있으면 같은 사용자 흉내 내기는 성공했습니다. 일반 권한 `logman query -ets`에서는 세션이 보이지 않습니다(5줄, net-cases F9와 같음) | 실험 7 [확인됨] |
| H11 | `RawEvent`에는 시각·계정 칸이 없습니다(provider·id·header_pid·data). `event_line`은 data 맵 전체를 다시 써서 내보냅니다. `Table`은 모르는 공급자·Id를 무시하고, 프로세스 시작·끝에서 그 PID의 이름·DNS를 지웁니다 | `src/core/netconn.rs:20`~`:41`·`:169`~`:179`·`:338`~`:342`, `src/core/collector.rs:181`~`:197` [확인됨] |
| H12 | 허브의 `Publisher::publish`는 줄 하나를 **모든 클라이언트 큐에 똑같이** 넣습니다(클라이언트별 거르기 자리 없음). `attach()`는 신원을 보지 않고 판 줄을 넣습니다. 상한은 전체 8개 하나뿐입니다 | `src/core/collector.rs:214`~`:236`·`:289`~`:312`·`:248`, `src/core/pipe_server.rs:365` [확인됨] |
| H13 | 릴리스 수집기는 인자가 0개이면 2를 돌려주고 끝납니다(실제 수집 없음). `serve_forever`에는 멈춤 경로가 없고 3600초 잠들기를 끝없이 반복합니다 | `src/collector_main.rs:11`~`:28` [확인됨] |
| H14 | Kernel-Network 이벤트의 머리 PID는 프로그램이 아닙니다(4 등). 프로그램은 내용의 PID 칸입니다. DNS-Client는 머리 PID가 물어본 프로그램이고 가짜를 쓸 수 있습니다(머리 PID = 쓴 프로그램). ETW 세션은 만든 프로세스가 끝나도 남습니다. LOCAL SERVICE로 세 공급자를 받을 수 있습니다(예약 작업으로 확인 — 서비스로 확인한 것은 아님) | 작업자가 옮긴 관리자 실측 ①~⑤, `src/core/netconn.rs:3`~`:5` [확인됨] |
| H15 | ETW 확장 데이터의 SID(EVENT_ENABLE_PROPERTY_SID)는 **이벤트를 쓴 스레드**의 토큰입니다. 그래서 프로세스 시작 이벤트에서는 만든 쪽(부모·서비스)의 SID가 되고, Kernel-Network처럼 아무 문맥에서나 쓰이는 이벤트에서는 연결 주인과 무관할 수 있습니다. Kernel-Process 시작 이벤트에는 SessionID·ParentProcessID 칸은 있고 사용자 SID 칸은 없는 것으로 압니다 | [추측: MS 문서 EVENT_HEADER_EXTENDED_DATA_ITEM, Kernel-Process 매니페스트] |
| H16 | 실시간 소비자에게 오는 이벤트는 CPU 버퍼 사이에서 시각 순서가 보장되지 않을 수 있습니다 | [추측: MS 문서 ETW 실시간 소비] |
| H17 | LOCAL SERVICE 기본 특권에는 SeImpersonatePrivilege·SeAssignPrimaryTokenPrivilege가 들어 있습니다. 이른바 "potato" 기법으로 SYSTEM을 얻는 재료입니다. SeImpersonate가 없으면 다른 사용자 흉내 내기가 식별(Identification) 수준으로 낮아지지만, 신원 판정에는 그 수준이면 충분합니다 | [추측: MS 문서 LocalService 계정·ImpersonateNamedPipeClient] |

## 1. 사례 표

심각도는 net-cases 기준을 따릅니다. 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우, 높음은 다른 사용자·악성 프로그램이 기록을 읽거나 꾸미거나 수집을 멈추는 경우, 중간은 오표시·자원·남는 것, 낮음은 그 밖입니다.

"자동" 열: ○ = 일반 권한 자동 테스트로 재현, △ = 일부만(판정 함수 단위는 ○, 실제 세션은 ✕), ✕ = 관리자·다른 계정·설치가 필요(사용자 실측).

"마커"는 시험 표식입니다. 다른 계정 B의 프로그램이 TEST-NET 주소로 UDP를 보내 만듭니다. 예: `192.0.2.77:9`, 이름 `b-mark-<무작위>.invalid`. 판정은 **A의 파이프 클라이언트가 받은 원 바이트**에서 그 표식을 셉니다(앱 화면이 아니라 파이프 바이트).

### 1-1. 다른 계정 줄 거르기(D2 (나))

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| B1 | 높음 | **클라이언트 신원 판정 실패**: SQOS 없는 기본 열기는 1368로 흉내 내기 불가(H2). Anonymous로 열면 토큰을 열 수 없음(1347). SMB 클라이언트 PID는 65279(G9). 판정 실패를 "시스템"·"모두 보기"로 처리하면 새어 나감 | 같은 사용자 클라이언트를 ① SQOS 없이 ② Anonymous ③ Identification ④ Impersonation으로 열어 재생 줄(표식 포함)을 보냄 → 판정이 안 되는 클라이언트(①은 D-B9대로, ②는 언제나)가 받은 이벤트 줄 0(판 줄·심장 박동 말고 `provider` 줄 0). 그 연결은 3초 안에 끊기거나, 연결 자리 상한을 세는 데 들어가지 않음. 긍정 전제: ③·④는 자기 표식 줄을 2초 안에 받음 | ○ | M6·N3·N7 | NET-3b |
| B2 | 높음 | **PID·세션 ID로 계정 판정**: `runas /user:B`로 A의 대화형 세션 안에 띄운 B 프로그램은 세션 ID가 A와 같음. B가 "로그온 여부와 상관없이" 예약 작업을 돌리면 세션 0에서 B 계정 프로세스가 됨. 클라이언트 PID는 재사용됨(H9) | ① A 세션 안에서 runas로 띄운 B의 마커 송신 → A가 받은 바이트에 B 마커 0 ② 같은 방법으로 띄운 B의 시험 클라이언트(Identification)가 받은 바이트에 A의 마커(A의 curl·UDP 표식) 0 ③ B의 세션 0 예약 작업이 보낸 마커 → A 바이트에 0. 긍정 전제: B 자신의 클라이언트는 B 마커를 받음 | ✕ | M6·N3 | NET-3b |
| B3 | 높음 | **이벤트 종류마다 다른 PID 칸**: Kernel-Network의 머리 PID는 4 등(H14). 머리 PID로 계정을 정하면 PC 전체 연결이 "System"으로 통과함. Kernel-Process는 머리 PID가 부모임 | 판정 입력: B 계정으로 알려진 PID p에서 Kernel-Network 이벤트(머리 PID 4, 내용 PID p, daddr = B 마커) → A 쪽 출력 0. DNS 3008(머리 PID p)도 0. Kernel-Process 1(머리 PID = A의 프로세스, 내용 ProcessID p, ImageName에 B 표식)도 0. 긍정 전제: 내용 PID가 A의 프로세스이면 A 쪽 출력 1 | △ | N3·N25 | NET-3b |
| B4 | 높음 | **계정의 출처가 "만든 쪽"**: 프로세스 시작 이벤트의 SID 확장 데이터나 부모로 계정을 정하면(H15), SYSTEM이 B 대신 만든 프로세스가 "시스템"이 됨. 예: runas(seclogon), 작업 스케줄러, COM·스토어 앱(DcomLaunch), 로그온 때 winlogon·userinit이 만든 B의 explorer | B가 ① runas ② 예약 작업 ③ 스토어 앱·COM으로 시작한 프로그램 ④ B 로그온 직후 B explorer가 띄운 프로그램에서 마커 송신 → A 바이트에 B 마커 0(각 경로마다). 긍정 전제: B의 클라이언트는 받음 | ✕ | N3 | NET-3b |
| B5 | 높음 | **세션 시작 전부터 있던 프로세스**: 앱이 붙기 전(D5)에 시작한 프로세스는 시작 이벤트가 없어 계정을 모름. 수집기는 LOCAL SERVICE라 프로세스를 열 수도, 목록 API로 SID를 얻을 수도 없음(H4·H5) | B가 앱 연결 전부터 1초마다 마커를 보내는 프로그램을 띄워 둠 → A의 앱이 붙은 뒤 60초 동안 A 바이트에 B 마커 0. A가 미리 띄워 둔 같은 프로그램의 줄은 D-B2대로(보이거나, "계정 모름 n"으로 셈 — 0으로 숨지 않음) | B 부분 ✕ / A 부분 △ | N3·D5 | NET-3b |
| B6 | 높음 | **PID 재사용·순서 바뀜·놓친 이벤트**: B의 프로세스 p가 끝나고 A의 새 프로세스가 p를 받음(H9 — 실제로 흔함). 실시간 전달은 순서가 바뀔 수 있음(H16). 끝 이벤트를 버퍼에서 놓칠 수 있음(N28) | 판정 입력에서 다음 순서마다 A 바이트에 B 표식 0, B 바이트에 A 표식 0: ⓐ B 시작(p) → B 연결 → B 끝 → A 시작(p) → A 연결 ⓑ ⓐ에서 B 끝 이벤트를 빼고 그 자리에 "놓침 n" ⓒ A의 연결이 A 시작보다 먼저 도착 ⓓ B의 DNS 3008(머리 PID p)이 A 시작 뒤에 도착. 역할을 바꾼 A↔B도 같음. 긍정 전제: ⓐ에서 A의 줄은 A에게 1개 | 단위 ○ / 실제 ✕ | N30·M6 | NET-3b |
| B7 | 중간 | **계정 기억표 밀어내기**: B가 짧은 프로세스를 대량으로 띄워 PID → 계정 기억을 상한 밖으로 밀어냄. 그 뒤 B의 오래 도는 프로세스가 "모름"이 되고, 그것을 허용으로 다루면 새어 나감 | B가 짧은 프로세스 20,000개를 띄운 뒤(또는 판정 입력으로 시작 이벤트 20,000개), B의 오래 도는 마커 → A 바이트에 0. 수집기 작업 집합 증가 +16MiB 이하 | 단위 ○ / 실제 ✕ | N28·N30 | NET-3b |
| B8 | 높음 | **"시스템 서비스" 판정 경계**: S-1-5-18·19·20 말고도 서비스 가상 계정 S-1-5-80-*, IIS S-1-5-82-*, DWM S-1-5-90-*, UMFD S-1-5-96-*, PID 0·4(커널), 계정 모름이 있음. **세션 0 = 서비스**로 판정하면 B의 세션 0 예약 작업이 통과함(B2 ③) | D-B3 표대로 SID 종류마다 판정 입력 1개씩 → 결정한 대로만 A에게 감(표와 다른 결과 0). 세션 0이면서 B 계정인 프로세스 → A에게 0 | △ | N3·D2 | NET-3b |
| B9 | 높음 | **시스템 서비스가 B 대신 한 연결**: B가 `Start-BitsTransfer`(BITS — svchost), WebDAV(WebClient), SMB 공유 열기(PID 4), 프린터를 쓰면 연결은 시스템 서비스 줄이 됨. 그 svchost의 DNS 이름(B가 고른 호스트)도 붙음. D2 (나)의 구조상 남는 길 | D-B4대로. 추천대로면 B의 BITS 받기 대상 이름이 A 쪽 svchost 줄에 보일 수 있음을 보고서·화면 안내에 적음. B 프로세스 자신(powershell 등)의 줄은 A에게 0 | ✕ | N3·D2·D12 | NET-3b |
| B10 | 높음 | **거르는 자리**: 수집기가 모든 줄을 보내고 앱이 거르면, 같은 사용자의 아무 프로그램(또는 B의 클라이언트)이 파이프 원 바이트에서 남의 줄을 읽음. 허브가 모든 큐에 같은 줄을 넣는 구조(H12). Kernel-Process ImageName에는 `C:\Users\<B 이름>\…`이 들어 있음 | 앱이 아닌 일반 시험 클라이언트(A, Identification)가 받은 원 바이트에 B 마커 0, B의 사용자 폴더 이름 글자 0, B 프로세스 이름 0. 판정 입력 단위: 거르기 뒤 큐에 들어간 줄만 셈 | B 부분 ✕ / 단위 △ | N3·N40 | NET-3b |

### 1-2. ETW 이벤트 바이트(수집기가 믿는 입력)

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| B11 | 높음 | **가짜 DNS-Client 이벤트의 바이트**(일반 권한이 쓸 수 있음 — H1). 내용이 서식(템플릿)보다 짧음. 끝 NUL 없는 문자열이 버퍼 끝까지 이어짐. 홀수 바이트 길이. 이벤트 최대(64KiB 가까이)를 QueryName 한 칸에 채움. 짝 없는 서로게이트·중간 NUL. 매니페스트에 없는 판(version 99)·모르는 Id. 문자열만 있는 이벤트(`WriteMessageEvent` — NET-1 writer가 씀). 같은 GUID로 쓴 TraceLogging 자기 설명 이벤트(칸 이름 `QueryName`을 int64로, 칸 10,000개, 칸 이름에 `"`·제어 문자). 해석 결함은 수집기 패닉 → (FFI 콜백이면) 프로세스 중단 → 모든 계정의 수집이 멈추고 세션은 남음(H14) | 각 꼴 1,000개씩 넣은 뒤: 수집기 PID 그대로(패닉·중단 0). 각 이벤트는 버리고 셈(버린 수 증가)이거나 정상 변환. 출력 한 줄 64KiB 이하(또는 정한 상한). 그 뒤 진짜 curl 마커 줄을 5초 안에 받음. 작업 집합 증가 +16MiB 이하. 단위: 만든 이벤트 바이트를 변환 함수에 넣어 패닉 0, 범위 밖 읽기 0(경계 검사 실패를 오류로 돌려줌) | 단위 ○ / 실제 ✕ | N25·N26·N27·N9 | NET-3b |
| B12 | 높음 | **머리 칸·제어 줄 꾸미기**: 가짜 이벤트의 data에 `provider`·`id`·`header_pid`·`PID`·`lost`·`hb`·`sumun_collector` 칸을 넣거나, 칸 값에 줄바꿈·JSON 조각을 넣어 출력의 머리 칸이나 "놓친 수"·판 줄로 읽히게 함 | 출력의 provider·id·header_pid는 ETW 머리 값(GUID → 정한 이름)에서만 나옴. 가짜의 header_pid = 쓴 프로그램 PID. 앱의 놓친 수·판 상태 변화 0. 받은 바이트에서 날 줄바꿈 0x0A는 줄 끝에만 있고, 이벤트 하나가 출력 0줄 또는 1줄 | 단위 ○ / 실제 ✕ | N25·M10·N28 | NET-3b |
| B13 | 높음 | **가짜 폭주로 놓치게 하기**: 일반 권한 프로그램(A든 B든)이 DNS-Client 이벤트를 최대 속도로 써서 세션 버퍼를 채움 → 진짜 Kernel-Network 이벤트를 놓침(숨기기). B의 폭주가 A의 큐를 채워 A의 클라이언트가 끊김(M8) | 10초 동안 가짜 20만 개를 쓰는 사이 A의 curl 마커: 받거나, 앱의 "놓친 이벤트 n"이 5초 안에 n>0(놓쳤는데 0 아님). B의 폭주 중 A의 클라이언트 연결 유지(끊김 0), A 마커는 2초 안에 받음. 폭주가 끝나면 5초 안에 정상. 수집기 작업 집합 상한 이하 | ✕ | N28·N29·M8 | NET-3b |
| B14 | 중간 | **놓친 이벤트 수의 출처·전달**: 세션 통계·실시간 놓침 기록에서 오지 않거나, 변환·큐에서 수집기가 버린 수가 빠지거나, 늦게 붙은 클라이언트에게 가지 않음 | 일부러 작은 버퍼로 놓치게 한 시험(디버그 전용 설정, B22·B32와 함께)에서 앱의 놓친 수 n>0(긍정 전제), 보통 부하에서는 0. 수집기가 버린 이벤트(B11)도 정한 칸에 셈. 놓친 수는 계정 정보 없이 모든 클라이언트에게 감 | △ | N28 | NET-3b |
| B15 | 중간 | **보내는 이벤트·칸 줄이기**: DNS-Client를 모든 키워드로 켜면 DNS 서버 주소·인터페이스 같은 이벤트도 옴. 수집기가 data 전체를 넘김(H11). 다른 키워드가 켜지면 Kernel-Process의 이미지 적재(파일 경로) 등도 옴 | 브라우저를 쓰며 60초 실제 수집한 받은 바이트에서 (provider, id) 종류 ⊆ 정한 목록(예: KN 10·11·12·26·27·28·42·43·58·59, DNS 3008, KP 1·2). data 칸 이름 ⊆ 정한 목록. 목록 밖 0 | 단위 ○ / 실제 ✕ | N38·N8 | NET-3b |

### 1-3. ETW 세션 수명

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| B16 | 높음 | **같은 이름의 세션이 이미 있음**: ⓐ 관리자 도구나 LOCAL SERVICE 이웃(H6)이 같은 이름으로 다른 공급자(표식 공급자 등)를 켠 세션을 먼저 만듦 → 수집기가 그 세션을 소비하면 공격자가 고른 이벤트가 들어옴. "지난 실행이 남긴 것"으로 보고 멈추면 남의 세션을 멈춤(N23) ⓑ 수집기가 죽어 자기 세션이 남음(H14) | ⓐ 미리 만든 같은 이름 세션의 공급자 목록·상태가 수집기 시작 전후로 같음. 그 세션에서 온 이벤트가 앱에 0. 앱 상태는 고정 문구("수집기 시작 못함" 류) ⓑ 수집기를 다시 시작하면 5초 안에 sumun 세션 1개(남은 것 정리). 죽어 있던 동안의 curl 마커는 받은 바이트에 0(D-M1·N39) | ✕ | N23·N39 | NET-3b |
| B17 | 높음 | **남이 세션을 멈추거나 바꿈**(관리자·LOCAL SERVICE 이웃): `logman stop <세션> -ets` → 조용히 빈 목록(숨기기). `logman update <세션> -p Microsoft-Windows-WinINet -ets`나 다른 컨트롤러의 EnableTraceEx2로 공급자·키워드 추가. 메타데이터 이름이 "Microsoft-Windows-Kernel-Network"인 다른 GUID의 TraceLogging 공급자를 켬 | 멈춘 뒤 10초 안에 앱 상태가 바뀜(빈 목록만 남지 않음). 다시 이어지거나 상태가 그대로 유지됨. 더한 공급자 GUID의 이벤트는 받은 바이트에 0. 이름이 같고 GUID가 다른 공급자의 이벤트도 0(공급자 판정은 GUID로). 세 공급자의 목록 밖 Id도 0(B15) | ✕ | N8·N23 | NET-3b |
| B18 | 중간 | **앱이 없을 때 세션 0(D5)**: 마지막 클라이언트가 정상 종료, `taskkill /F`, 연결만 하고 읽지 않음(M8로 끊김) 등으로 떠남 | 각 경우 떠난 뒤 5초 안에 관리자 `logman query -ets`의 sumun 세션 0. 서비스가 클라이언트 없이 10분 도는 동안 1초마다 본 sumun 세션 수가 늘 0. 다시 붙으면 2초 안에 세션 1(긍정 전제) | ✕ | N39·M11·M12 | NET-3b |
| B19 | 중간 | **시작·멈춤 폭주**: 연결·끊기 200회(10초 안). 멈춤을 기다리지 않는 원천(`Source::stop`)이 바로 다시 시작하면 같은 이름이 아직 있어 "이미 있음" → 시작 실패나 B16의 오판. `life` 잠금 안에서 ETW 시작·멈춤이 오래 걸리면 새 클라이언트의 attach가 막힘 | 폭주 동안 1초마다 본 sumun 세션 수 ≤ 1. 끝난 뒤 5초 안에 0. 마지막에 붙은 클라이언트는 판 줄을 2초 안에 받고 마커 줄을 5초 안에 **정확히 1번** 받음. 핸들·스레드 수 기준선 +20 이하. 남의 세션 멈춤 0 | 원천 흉내 ○ / 실제 ✕ | M11·N23 | NET-3b |
| B20 | 중간 | **수집기가 죽은 뒤 남는 세션**: 앱이 붙은 채 수집기가 죽으면(B11 중단, 관리자 `taskkill /F`) 세션은 남아 커널 버퍼에 계속 담음(H14). 다시 시작될 때까지 그대로 | 죽은 뒤 10초 안에 앱 상태 "수집기 꺼짐" 류. 수집기가 다시 시작되면(SCM 재시작 또는 수동) 5초 안에 남은 세션 정리, 빈틈 동안의 마커 0(B16 ⓑ). 다시 시작되지 않을 때 남는 시간은 D-B6대로 | ✕ | N22·N39 | NET-3b(재시작 설정은 NET-5) |
| B21 | 낮음 | **세션 수 고갈**: 시스템 세션 상한(64 [추측])까지 남이 채움 | 앱 상태 고정 문구. 다시 시도 간격 1초 이상, 수집기 CPU 평균 2% 이하, 핸들 증가 +20 이하. 자리가 나면 30초 안에 이어짐 | ✕ | N23 | NET-3b |
| B22 | 낮음 | **디버그 실제 ETW 시험과 서비스가 섞임**: 시험용 디버그 수집기(관리자 실행)가 서비스와 같은 세션 이름을 쓰면 서로의 세션을 "남은 것"으로 정리함 | 서비스가 도는 동안 디버그 수집기를 실제 ETW로 켜고 끔 → 서비스 세션의 상태·공급자 목록 변화 0, 서비스 클라이언트의 마커 수신 끊김 0. 두 세션 이름이 다름 | ✕ | N23·M19 | NET-3b |

### 1-4. 계정마다 연결 상한(D-M5 (나))·신원 확인

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| B23 | 중간 | **상한 우회·막기**: ⓐ B와 서비스 계정(LOCAL SERVICE·NETWORK SERVICE 클라이언트도 인증된 사용자라 읽기 열기 가능)이 계정마다 몫을 채워 전체 상한 8을 다 씀 → A가 못 붙음 ⓑ B가 열기·닫기를 최대 속도로 되풀이해 기다리는 인스턴스 둘을 늘 바쁘게(231) 함 ⓒ 판정 안 되는 클라이언트(B1)가 자리를 붙잡음 ⓓ 같은 계정의 5번째 | ⓐ A의 앱이 붙거나 "수집기 없음"과 다른 고정 상태. 다른 쪽이 끊으면 1분 안에 붙음 ⓑ B 폭주 중 A가 5초 동안 10번 시도해 1번 이상 판 줄을 받음 ⓒ Anonymous 클라이언트 100개를 잡아 둔 동안 A(Identification)가 2초 안에 붙음 ⓓ 같은 계정의 상한+1번째는 판 줄 없이 끊기고, 먼저 붙은 것들은 계속 받음 | ⓑⓒⓓ ○ / ⓐ ✕ | M7·N10 | NET-3b |
| B24 | 중간 | **흉내 내기 뒤 되돌리기 실패**: 신원 확인 중 오류 경로에서 RevertToSelf를 빠뜨리면 accept 스레드가 클라이언트 신원(식별 수준이면 개체 열기 실패)으로 남음 → 다음 인스턴스 만들기·세션 다시 시작이 실패하거나 클라이언트 소유로 만들어짐 | 섞인 연결 1,000개 뒤(SQOS 없음·Anonymous·Identification·Impersonation·연결 직후 닫기): 새 클라이언트가 2초 안에 붙어 판 줄을 받음(긍정 전제). 새 인스턴스의 SD 주인(O:) = 수집기 자신. 수집기 스레드 중 흉내 토큰을 가진 것 0(관리자 확인, ✕) | ○ / 스레드 확인 ✕ | M2·M3 | NET-3b |

### 1-5. 서비스로 실행(LOCAL SERVICE)

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| B25 | 높음 | **같은 LOCAL SERVICE 계정의 이웃**(이 PC에서 34개 서비스, 33개 프로세스 — H6): ⓐ 파이프 SD가 토큰 사용자 S-1-5-19에 FA를 줌(H7) → 이웃이 같은 이름 인스턴스를 더해 앱 연결을 가로챔(M3·G3) ⓑ 수집기 프로세스의 기본 DACL이 같은 계정에 전체 권한을 주면, 이웃이 메모리(모든 계정의 줄)를 읽거나 코드를 넣음 ⓒ 이웃이 세션을 제어함(B17) | 서비스로 뜬 수집기 파이프의 SDDL에서 S-1-5-19·AU·IU·BU·WD에 GA·GW·FA·0x4(FILE_APPEND_DATA)·WD·WO 0개. LOCAL SERVICE 시험 프로세스(관리자가 만든 예약 작업)로 ① 같은 이름 인스턴스 만들기 → 오류 5 ② `OpenProcess(수집기, PROCESS_VM_READ / PROCESS_VM_WRITE / PROCESS_CREATE_THREAD / PROCESS_DUP_HANDLE)` → 각각 오류 5. 긍정 전제: 같은 시험 프로세스의 읽기 열기는 됨 | SDDL 글자 △ / 나머지 ✕ | M3·N2·N1 | NET-3c |
| B26 | 높음 | **특권 과다**: LOCAL SERVICE 기본 특권 SeImpersonate·SeAssignPrimaryToken(H17). 일반 사용자의 가짜 DNS 이벤트(B11)로 수집기 결함을 쳐 LOCAL SERVICE 코드 실행 → potato로 SYSTEM으로 이어지는 사슬 | 서비스 프로세스 토큰의 특권(관리자 Process Explorer·`Get-Process` 토큰 조회)에 SeImpersonate·SeAssignPrimaryToken·SeIncreaseQuota·SeAudit·SeSystemtime·SeTimeZone·SeShutdown·SeUndock·SeCreateGlobal·SeDebug·SeTcb·SeBackup·SeRestore·SeTakeOwnership·SeLoadDriver 0(D-B8 목록 밖 0). 긍정 전제: 그 상태에서도 B1의 Identification 클라이언트 판정과 ETW 세션이 됨 | ✕ | N19 | NET-3c |
| B27 | 중간 | **등록 설정이 기대와 다름**(NET-5 실수·옛 판): SYSTEM이나 사용자 계정으로 등록, 서비스 SID 종류 NONE(H7의 S-1-5-19 FA 그대로), ImagePath에 인자, 필요한 특권 목록 없음 | D-B10대로. 추천대로면 각 경우 수집기가 파이프를 열지 않고(그 이름 0), ETW 세션 0, SCM 상태 STOPPED와 정한 종료 코드. 기대대로 등록한 경우에는 RUNNING(긍정 전제) | ✕ | N16·N19 | NET-3c(등록 쪽은 NET-5) |
| B28 | 중간 | **SCM 밖에서 실행**: 릴리스 `sumun-collector.exe`를 일반 사용자나 관리자가 직접 실행(더블 클릭) → 콘솔 대체 경로가 있으면 일반 사용자는 릴리스 이름 선점(N1), 관리자는 서비스 보호 없는 수집 | 일반 사용자 실행 → 3초 안에 종료 코드 ≠0, `\\.\pipe\sumun-collector` 0(그 동안 1초마다 확인). 관리자 실행 → 같고, sumun 세션 0 | 일반 ○ / 관리자 ✕ | N1·N13 | NET-3c |
| B29 | 중간 | **서비스 제어 요청**: 클라이언트 3개와 세션이 도는 중 `sc stop`. 끄기(SHUTDOWN·PRESHUTDOWN). PAUSE·CONTINUE. 사용자 정의 제어 128~255(`sc control <서비스> 200`). 세션 시작 도중 멈춤 요청. 멈춤이 오래 걸려 SCM이 끝내면 세션이 남음(B20) | `sc stop` → 5초 안에 STOPPED, 붙은 클라이언트의 읽기가 2초 안에 EOF, sumun 세션 0, 파이프 이름 0, 프로세스 끝. PAUSE·사용자 정의 제어 → 상태·PID 그대로(거부·무시). 시작 도중 멈춤도 5초 안에 STOPPED이고 세션 0 | ✕ | N22·M15 | NET-3c |
| B30 | 중간 | **자식·바깥 연결·파일·자기 줄 숨김**(N20·N38): 수집기가 자기 PID 이벤트를 걸러 버리면 "바깥 연결 0" 확인이 눈먼 검사가 됨. 계정 이름 찾기(LookupAccountSid)는 도메인 SID에서 바깥(DC)에 물을 수 있음. LOCAL SERVICE 프로필(`C:\Windows\ServiceProfiles\LocalService\…`)은 이웃 34개와 함께 씀 | 앱 연결·curl을 섞은 10분 동안: 수집기 PID가 부모인 프로세스 0. 수집기 PID의 Kernel-Network 이벤트 0(수집기가 자기 PID를 따로 걸러 내지 않는다는 것을 단위에서 확인 — 긍정 전제). LOCAL SERVICE 프로필·`C:\ProgramData`·`C:\Windows\Temp`에 새 파일 0. 수집기 창 0, 듣는 포트 0 | 단위 일부 ○ / 실제 ✕ | N20·N38·N6 | NET-3c |
| B31 | 중간 | **충돌 덤프에 모든 계정의 줄**: 수집기가 충돌하면 Windows 오류 보고(WER)가 덤프를 남기거나(LocalService CrashDumps·ProgramData WER) 바깥으로 보냄 | 수집기 충돌 시험(충돌을 만드는 방법은 시험 설계에서 — 예: 디버그 빌드의 충돌 인자를 같은 등록 설정으로) 뒤 WER 폴더·LocalService CrashDumps에 sumun-collector 새 파일 0. WerFault의 바깥 연결 0 | ✕ | N38 | NET-5(등록) + NET-3c |
| B32 | 높음 | **디버그 전용 실제 ETW 경로가 릴리스로**: B14·B22 시험을 위해 둔 인자(예: 실제 ETW 켜기, 세션 이름, 작은 버퍼, 공급자 고르기, **계정 거르기 끄기**)나 `SUMUN_*` 환경 변수, ServiceMain 인자(`sc start <서비스> <인자>`)가 릴리스에서도 먹힘 | 릴리스 실행 파일 바이트에 그 인자 글자 0(긍정 전제: 디버그에는 있음). 릴리스에 그 인자를 주면 3초 안에 종료 코드 ≠0이고 파이프·세션 0. 환경 변수를 주어도 동작 변화 0. ServiceMain 인자를 주어 시작하면 인자 무시 또는 시작 거부(✕). 디버그 빌드에도 "거르기 끄기"가 있다면 그 출력 이름이 릴리스 파이프 이름이 아님(M19) | ○ / ServiceMain ✕ | M16·N13·D8 | NET-3b(인자) + NET-3c(ServiceMain) |

사례 수: 치명 0 / 높음 17(B1·B2·B3·B4·B5·B6·B8·B9·B10·B11·B12·B13·B16·B17·B25·B26·B32) / 중간 13(B7·B14·B15·B18·B19·B20·B23·B24·B27·B28·B29·B30·B31) / 낮음 2(B21·B22). 합 32.

- 배정 요약
  - NET-3b: B1~B24.
  - NET-3c: B25~B30.
  - 걸치는 것: B31(NET-5 + NET-3c), B32(NET-3b 인자 + NET-3c ServiceMain), B20의 재시작 설정(NET-5), B27의 등록 쪽(NET-5).
- 일반 권한 자동으로 판정할 수 있는 것(전부 또는 일부): B1, B3·B6·B7·B11·B12·B15(판정·변환 단위), B10·B14(단위 일부), B19(원천 흉내), B23 ⓑⓒⓓ, B24, B28(일반 사용자), B30(단위 일부), B32(인자).
- 나머지는 관리자·다른 계정·설치가 필요합니다(사용자 실측). 자동으로 할 수 있는 사례도 "판정 입력"에 계정 정보를 넣을 수 있는 시험 자리가 있어야 합니다. 지금 `RawEvent`와 허브에는 그 자리가 없습니다(H11·H12).

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-B1 | 수집기가 "이 연결은 어느 계정 프로그램인가"를 어떻게 아나(B2~B6) | (가) 프로세스 시작 이벤트에 붙는 SID(만든 쪽 기준 — B4에서 틀림) / (나) 세션 번호(runas·세션 0에서 틀림 — B2) / (다) 계정 판정이 필요한 부분만 SYSTEM 권한으로(프로세스를 열어 토큰을 읽음) + 특권 줄이기 / (라) LOCAL SERVICE로 확인되는 것만 보내고 나머지는 거름 | 먼저 관리자 실측(LOCAL SERVICE 서비스가 사용자 프로세스를 열 수 있는지, 시작 이벤트의 SID 확장 데이터가 실제로 무엇인지 — H4·H15가 [추측]인 부분). 결과가 나오기 전 규칙은 (라) | 실험 결과 LOCAL SERVICE에게는 남의 프로세스 계정을 알려 주는 길이 거의 없습니다(H4·H5). (가)·(나)는 쉽지만 다른 사람 기록이 새는 구멍이 실제로 있습니다. (다)는 정확하지만 권한이 커집니다(D4 대가). 모르면 거르는 쪽이 사생활에는 안전합니다 |
| D-B2 | 계정을 모르는 줄(시작 전부터 있던 프로세스, 기억에서 밀림, 놓친 뒤)을 어떻게 하나 | (가) 아무에게도 보내지 않고 "계정 모름 n"만 셈 / (나) 모두에게 "알 수 없음"으로 보임 / (다) 시스템 서비스로 봄 | (가) | (나)·(다)는 B가 "모름"을 만들어 내기만 하면(B7) A에게 보입니다. 대가로 앱을 켜기 전부터 돌던 내 프로그램 줄이 빠질 수 있어 수를 보여 오해를 줄입니다 |
| D-B3 | "시스템 서비스"는 어디까지인가(B8) | (가) SYSTEM·LOCAL SERVICE·NETWORK SERVICE(S-1-5-18·19·20)만 / (나) (가) + 서비스 가상 계정 S-1-5-80, IIS S-1-5-82, DWM S-1-5-90, UMFD S-1-5-96, PID 0·4 / (다) 세션 0 전체 | (나), 세션 0으로는 판정하지 않음 | Windows 서비스는 가상 계정으로도 돕니다. 커널(PID 4)은 업데이트·파일 공유 연결을 냅니다. 세션 0에는 다른 사용자의 예약 작업도 돌아 (다)는 새는 길입니다 |
| D-B4 | 시스템 서비스가 다른 사용자 대신 한 연결(B9 — BITS·WebDAV·파일 공유)을 어떻게 하나 | (가) 보임(D2 (나)의 결과로 받아들이고 보고서·화면에 안내) / (나) 시스템 서비스 줄의 DNS 이름은 숨김 / (다) 시스템 서비스 줄은 관리자 앱에만 | (가) | "내 PC가 인터넷과 주고받는 모든 것"(목표)에는 서비스 연결이 들어갑니다. 서비스 줄이 누구 몫인지는 Windows가 알려 주지 않습니다. 남는 노출(상대 이름·크기)을 숨기지 말고 알리는 편이 정직합니다 |
| D-B5 | 같은 이름 세션이 이미 있을 때 "내가 남긴 것"과 "남의 것"을 어떻게 가리나(B16) | (가) 고정 이름, 있으면 무조건 멈추고 새로 만듦(남의 것도 멈춤) / (나) 고정 이름, 있으면 "시작 못함"(내 남은 것도 재부팅까지 못 치움) / (다) 수집기만 쓸 수 있는 곳에 지난 세션 이름(시작마다 새 꼬리)을 적어 두고 그것만 정리 | (다) | (가)는 남의 세션을 끕니다(N23). (나)는 한 번 죽으면 계속 못 켭니다. (다)는 이름을 남이 흉내 내도 "기록된 이름"이 아니면 건드리지 않습니다. 기록 장소는 LOCAL SERVICE 이웃이 못 쓰는 곳이어야 합니다(H6) |
| D-B6 | 수집기가 죽은 뒤 남은 세션(B20)을 누가 언제 치우나 | (가) 서비스 실패 시 자동 다시 시작(NET-5 등록) + 시작할 때 정리 / (나) 치우지 않음(재부팅까지) | (가) | 남은 세션은 아무도 안 보는데 PC 전체 기록을 커널 메모리에 계속 담습니다(N39). 다시 시작 횟수 한도는 NET-5에서 정합니다 |
| D-B7 | 서비스 전용 SID를 어떻게 쓰나(B25) | (가) UNRESTRICTED — 서비스 SID로 파이프·프로세스를 이웃과 구별 / (나) RESTRICTED — 쓰기까지 제한(ETW·파이프가 될지 [추측]) / (다) 쓰지 않음(S-1-5-19 그대로) | (가)를 기본으로, (나)는 관리자 실측 뒤 | 같은 LOCAL SERVICE 계정으로 34개 서비스가 돕니다(H6). (다)면 그중 하나만 뚫려도 파이프를 가로챕니다. (나)는 더 안전하지만 ETW 세션을 열 수 있는지 아직 모릅니다 |
| D-B8 | 서비스 특권을 줄이나(B26) | (가) 필요한 특권만 등록(예: SeChangeNotify) / (나) 기본 그대로 | (가) | SeImpersonate 등은 LOCAL SERVICE에서 SYSTEM으로 올라가는 잘 알려진 재료입니다. 신원 판정은 식별 수준이면 충분해 이 특권이 필요 없습니다(H17 [추측] — B26 긍정 전제로 확인) |
| D-B9 | SQOS 없이 여는 클라이언트(H2 — 1368)를 어떻게 하나 | (가) 판정 못 함 → 거부. 앱·시험 클라이언트는 SQOS Identification으로 열어야 함 / (나) 파이프를 양방향으로 바꿔 한 바이트를 읽은 뒤 판정(D-M2를 뒤집음) / (다) PID·세션으로 대신(B2에서 틀림) | (가) | 앱이 Identification으로 열면 가짜 서버가 앱의 권한을 빌리지도 못합니다(N7). (나)는 앱이 쓸 길이 다시 생깁니다(N8·N9). 주의: node·.NET 기본 파이프 클라이언트가 SQOS를 주는지는 실험하지 않았습니다 — NET-T·NET-4 시험 클라이언트가 이 규칙에 걸릴 수 있습니다 |
| D-B10 | 등록 설정이 기대와 다를 때(B27) 실행 파일이 스스로 확인하나 | (가) 계정·서비스 SID·인자를 시작할 때 확인하고 다르면 거부 / (나) 설치기(NET-5)만 믿음 | (가) | 설치기 실수나 옛 판이 SYSTEM으로 등록하면 PC 전체 기록이 가장 강한 권한에서 다뤄집니다. 확인 비용은 작습니다 |
| D-B11 | 누가 파이프에 붙을 수 있나(B23 ⓐ) | (가) 지금처럼 인증된 사용자(AU — 서비스 계정 포함) / (나) 대화형 로그온 사용자만 | (나) | 서비스 계정 클라이언트는 이 앱에 필요 없습니다. 그들이 연결 자리를 차지하거나 시스템 줄을 받는 길이 줄어듭니다. 원격 데스크톱 사용자도 대화형이라 앱은 그대로 됩니다 [추측] |
| D-B12 | 수집기 충돌 덤프를 남기나(B31) | (가) 오류 보고·덤프에서 수집기 빼기(NET-5 등록) / (나) Windows 기본 | (가) | 덤프에는 PC 모든 계정의 연결·DNS 이름이 들어가고, 기본 설정이면 바깥으로 보내질 수 있습니다 |
| D-B13 | 실제 ETW를 시험하는 디버그 경로(B14·B22·B32)를 두나 | (가) 디버그 빌드에만, 세션 이름 앞머리를 다르게, 계정 거르기를 끄는 인자는 두지 않음 / (나) 두지 않음 — 실제 ETW는 설치한 서비스로만 시험 | (가) | 놓친 이벤트 긍정 전제(B14)처럼 서비스로는 만들기 어려운 시험이 있습니다. 거르기를 끄는 문은 릴리스로 새면 바로 B10이 되므로 디버그에도 두지 않는 편이 안전합니다 |

## 3. 한계

- 관리자·LOCAL SERVICE·다른 계정으로는 실험하지 않았습니다. 다음은 [추측]이며 관리자 실측이 필요합니다.
  - LOCAL SERVICE 서비스가 사용자 프로세스를 실제로 열 수 있는지(H4는 DACL만 봄)
  - LOCAL SERVICE에서 WTS 목록이 무엇을 주는지(H5는 일반 사용자 기준)
  - SID 확장 데이터·Kernel-Process 칸의 실제 값(H15)
  - 실시간 전달 순서(H16)
  - RESTRICTED 서비스 SID로 ETW 세션을 열 수 있는지(D-B7)
  - LOCAL SERVICE 기본 특권(H17)
  - 예약 작업 LOCAL SERVICE(NET-1b)와 실제 서비스 LOCAL SERVICE의 토큰 차이
- 공급자 등록 실험(H1)은 등록만 하고 이벤트는 쓰지 않았습니다. 가짜 DNS 이벤트의 바이트 꼴(B11)이 TDH 해석에서 실제로 어떻게 되는지는 세션이 있어야 볼 수 있습니다.
- 흉내 내기 실험(H2)은 같은 사용자, 같은 프로세스 안에서만 했습니다. 다른 계정 클라이언트에 대한 식별 수준, SeImpersonate가 없는 서버의 수준 낮춤은 [추측]입니다. node(libuv)·.NET 파이프 클라이언트의 기본 SQOS는 실험하지 않았습니다.
- PID 재사용(H9)은 `cmd.exe` 300개를 한 번만 잰 값입니다. 재사용 간격은 PC의 부하에 따라 다릅니다.
- 이 PC 한 대만 봤습니다. LOCAL SERVICE 서비스 수(H6)와 계정 수는 PC마다 다릅니다. 도메인 PC(LookupAccountSid가 DC에 묻는 경우 — B30)는 보지 않았습니다.
- 보지 않은 경로:
  - Kernel-Network가 보지 못하는 트래픽(WFP·드라이버 수준, VPN·Hyper-V 가상 어댑터 — 어느 계정으로 잡히는지)
  - 빠른 사용자 전환으로 두 사용자가 동시에 로그온한 상태의 실제 흐름(B2·B4는 이 상태가 필요)
  - Mac
- 같은 계정의 악성 프로그램이 파이프를 읽는 것(A의 줄을 A의 다른 프로그램이 봄)은 D2 (나)의 범위 밖으로 보고 사례로 두지 않았습니다.
- 구현이 생기면 B1·B10·B11·B24·B25를 코드와 대조해 다시 봐야 합니다. 특히 거르는 자리, 신원 확인 순서, 변환 함수의 경계 검사, 파이프 SD의 SID입니다.
- 실험 스크립트 두 개는 커밋하지 않았습니다. 실측 근거로 인용하려면 작업자가 `[NET-3b] 실측` 커밋으로 남겨야 합니다(O55).
