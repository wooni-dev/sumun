# [NET-3e] 보안 사례 — 지난 세션 이름 기록(서비스 레지스트리 키)과 시작 때 정리

- 출처: 2026-11-30, 별도 컨텍스트 보안 검토 에이전트(O10·O59 — NET-3e는 새 바깥 출력(레지스트리 쓰기), 새 입력(레지스트리 값을 읽어 세션 멈춤), 새 시험 경로(시험용 저장소)를 만들어 사례를 새로 받음).
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net3c-cases.md`(전체), `docs/ai/net3b-cases.md`(B16·B17·B19·B20·B21·B22 줄), `src/core/etw.rs`, `src/core/route.rs`(trace_name 근처), `src/core/service.rs`, `src/core/svc_win.rs`, `src/core/collector.rs`(인자·허브 attach/close/drop), `src/collector_main.rs`.
  - 읽지 않은 것: progress.md, docs/for-me/ 전체, method-feedback.md, 커밋 본문, `test/` 폴더.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적고, 추천은 결정 표에만 둔다.
- 이 문서는 net3c-cases **C12~C19**(+ C8, C16·C25의 "기록 정리" 칸, C20)와 net3b-cases **B16·B17·B20·B22**를 **레지스트리 장소(D-C4 (나))에 맞게 구체화·보강**한다. 파일에만 해당하던 것은 §1-0 표에 "해당 없음(이유)"으로 정리했다. 그대로 쓸 부분은 "C17 그대로"처럼 가리킨다.
- 실험 스크립트(일반 권한. 바꾸는 것은 `HKCU\Software\sumun-net3e-review-<무작위>` 아래뿐이고 끝에 지움. HKLM은 만들기 **시도**만 — 모두 거부됨. 서비스·시스템 설정 변경 없음, 바깥 연결 없음. 커밋하지 않았다 — 근거로 인용하려면 작업자가 `[NET-3e] 실측` 커밋으로 남겨야 한다, O55):
  - `scripts/probe/net3e-review/net3e-probe.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3e-review\net3e-probe.ps1`
    - ① HKLM 서비스 키 ACL 읽기, 기존 서비스 790개의 서비스 키·Parameters 키에서 서비스 SID 쓰기 ACE 세기 ② 일반 사용자가 HKLM 서비스 키 아래 키 만들기·쓰기로 열기 시도, `HKU\S-1-5-19`(LOCAL SERVICE 하이브) ACL 읽기 ③ HKCU 임시 키에 이상한 값(형·모양) 쓰고 raw·`RegGetValueW`·.NET으로 읽기, 값 이름 대소문자 ④ 1·16·64MiB 값 ⑤ 링크 키(REG_LINK) — 같은 하이브·HKLM·서비스 키를 가리키게 ⑥ 값을 쓴 직후 `FailFast`로 강제 종료한 뒤 값이 남는지 ⑦ 다른 프로세스가 값을 4초 동안 바꿔 쓰는 중 크기 질문→읽기 10,000번(섞임·234) ⑧ 지워진 키의 열린 핸들로 쓰기 ⑨ 릴리스·디버그 수집기 실행 파일의 레지스트리 API 글자.
  - 방법 결함 1건: 첫 실행에서 ②의 경로 배열이 PowerShell 배열 글자 규칙 때문에 둘로 쪼개져 `150e42fd`(HKLM 바로 아래)를 만들려 시도했다 — 87(잘못된 인자)로 거부, 아무것도 생기지 않음. 괄호로 고쳐 다시 돌렸고(`HKU\S-1-5-19` 읽기도 오류를 보이게 고침), 아래 출력은 ①③④⑤⑧⑨는 첫 판, ②⑥⑦은 고친 판이다(두 판 모두 같은 값).
  - 출력 요지(원문 줄 그대로, 긴 SID는 줄임):
    ```
    0.whoami = Mandatory Label\Medium Mandatory Level
    1.sddl[SYSTEM\CurrentControlSet\Services] = O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-…)
    1.sddl[SYSTEM\CurrentControlSet\Services\EventLog\Parameters] = O:SYG:SYD:AI(A;ID;KR;;;AU)(A;CIIOID;GR;;;AU)(A;ID;KR;;;SO)(A;CIIOID;GR;;;SO)(A;ID;KA;;;BA)(A;CIIOID;GA;;;BA)(A;ID;KA;;;SY)(A;CIIOID;GA;;;SY)
    1.sumun_collector_key_exists = False
    1.service_key_scan = keys=790 params_exist=435 read_err=0 svcsid_write_on_parameters=63 svcsid_write_on_service_key=3
    1.example = par:AarSvc O:S-1-5-80-956008885-…G:…D:PAI(…)(A;CIIO;GA;;;S-1-5-80-956008885-…)(A;;KA;;;S-1-5-80-956008885-…)…
    1.example = par:AppID O:BAG:SYD:PAI(A;CIIO;GA;;;SY)(A;;KA;;;SY)(A;CIIO;GA;;;LS)(A;;KA;;;LS)(A;;KA;;;BA)…(A;;KA;;;S-1-5-80-2078495744-…)…
    2.create_hklm[SYSTEM\CurrentControlSet\Services\sumun-collector] = rc=5
    2.create_hklm[SYSTEM\CurrentControlSet\Services\EventLog\sumun-net3e-review-69dbf8c2] = rc=5
    2.open_eventlog_params_set_value = 5
    2.sddl[HKU\S-1-5-19] = ERR MethodInvocationException … "Requested registry access is not allowed."
    3a.set … 3f.set_weird_type = 0            (형 0·1·2·3·6·7·0x1234, 홀수 길이, 끝 NUL 없음 모두 쓰기 성공)
    3.raw[m_noterm] = rc=0 type=7 len=60       3.get_multi[m_noterm] = rc=0 type=7 len=62   (RegGetValue가 끝 NUL을 덧붙임)
    3.raw[m_odd] = rc=0 type=7 len=63          3.get_multi[m_odd] = rc=0 type=7 len=63      (홀수 길이는 그대로 통과)
    3.raw[m_zero] = rc=0 type=7 len=0          3.get_multi[m_zero] = rc=0 type=7 len=4 bytes=00000000
    3.get_multi[v_sz|v_bin|v_expand|v_linktype|v_none|v_weird] = size_err=1630   (RRF_RT_REG_MULTI_SZ는 다른 형 거부)
    3.get_expand_rt_sz_default = rc=0 type=1 len=96 bytes=…2d0038002d0030…   (REG_EXPAND_SZ를 REG_SZ로 요청 → 펼쳐서 "형 1"로 돌려줌: %NUMBER_OF_PROCESSORS% → 8)
    3.get_expand_rt_expand_noexpand = rc=0 type=2 … 2d0025004e00…           (RRF_NOEXPAND면 그대로)
    3.dotnet_getvalue_expand = sumun-collector-8-0a1b2c3d
    3.dotnet_multi_empty_mid = [sumun-collector-1234-0a1b2c3d],[],[EventLog-System]
    3g.value_count_after_case = 1     3g.raw = … bytes=620000000000      (LastSessions·lastsessions는 같은 값 — 뒤에 쓴 것이 남음)
    4.set_1MiB = rc=0 ms=12   4.set_16MiB = rc=0 ms=52   4.set_64MiB = rc=0 ms=280   4.size_query_64MiB = rc=0 len=67108864
    5.open_through[link_same_hive] = rc=0   5.values_through[link_same_hive] = x
    5.open_through[link_to_hklm] = rc=5     5.open_through[link_to_service_key] = rc=5
    5.delete_link[*] = nt=0x0
    6.after_failfast = exit=0x80131623 value=[sumun-collector-1-00000001]
    7.race = all_a=167 all_b=6381 mixed=0 more_data=1897 other_err=0 reads=8445      (고친 판: all_a=290 all_b=7427 mixed=0 more_data=2479 reads=10196)
    8.delete_key_while_open = 0   8.set_on_deleted_handle = 1018   8.flush_on_deleted_handle = 1018
    9.time[release] = 2026-11-30T21:30:37
    9.str[release][RegOpenKeyExW|RegCreateKeyExW|RegSetValueExW|RegQueryValueExW|RegGetValueW|RegFlushKey|RegDeleteValueW|Parameters|CurrentControlSet] = 0
    9.str[release][sumun-collector-dbg] = 1   9.str[release][StartServiceCtrlDispatcherW] = 1   9.str[release][ControlTraceW] = 1
    9.str[debug][sumun-collector-dbg] = 1     9.str[debug][StartServiceCtrlDispatcherW] = 0
    z.left = False   z.left_any_review_keys = 0
    ```
  - 정리: 남은 검토 키 0개(두 판 모두). HKLM에는 아무것도 생기지 않았다(모든 만들기 5 또는 87). 새 파일은 위 스크립트 하나뿐. 실행 계정은 UAC로 걸러진 관리자 토큰(Medium).

## 0. 확인한 사실

| # | 사실 | 근거 |
|---|---|---|
| K1 | `HKLM\SYSTEM\CurrentControlSet\Services`는 BU 읽기, SY·BA 전체, 그리고 **CREATOR OWNER에게 전체를 상속(`(A;CIIOID;KA;;;CO)`)**합니다. 즉 서비스 키 아래에 **누가 새 키를 만들면 그 키의 주인이 만든 사람이 되고, 주인에게 전체 권한이 붙습니다**. 서비스 키의 기본 읽기는 AU 또는 BU(모든 사용자)입니다 — 기록 값은 누구나 읽을 수 있습니다 | 실험 ① [확인됨: ACL 글자]. "만든 이가 주인"은 [추측: MS 문서 — CO 상속 규칙] |
| K2 | 일반 사용자는 `Services\sumun-collector`도, 기존 서비스 키 아래 새 키도 **만들 수 없습니다**(5). 기존 `Parameters`를 쓰기로 열기도 5. 지금 `Services\sumun-collector` 키는 없습니다 | 실험 ② [확인됨] |
| K3 | 이 PC의 서비스 키 790개 중 Parameters가 있는 것 435개, 그중 **63개가 서비스 SID에 쓰기(KA 등)**를 줍니다. 서비스 키 **자체**에 서비스 SID 쓰기를 주는 것도 3개 있습니다. Windows 관례 중에는 Parameters의 **주인을 서비스 SID로** 두는 것(AarSvc·ADPSvc 등 `O:S-1-5-80-…`)과 LOCAL SERVICE(`LS`) 전체(AppID)도 있습니다 — 흔한 관례가 곧 "수집기만 쓰는 곳"은 아닙니다 | 실험 ① [확인됨] |
| K4 | `HKU\S-1-5-19`(LOCAL SERVICE 계정의 HKCU)는 일반 권한으로 열 수 없어 ACL을 보지 못했습니다. 같은 계정으로 도는 이웃 서비스(H6 — 34개)는 그 하이브를 함께 씁니다 | 실험 ② [확인됨: 읽기 거부]. 이웃이 쓸 수 있음은 [추측: 계정 프로필 하이브] |
| K5 | `RegSetValueExW`는 **어떤 형 번호든**(0x1234 포함), 홀수 길이, 끝 NUL 없는 REG_MULTI_SZ를 그대로 받아 씁니다. 읽을 때: raw(`RegQueryValueExW`)는 쓴 바이트 그대로. `RegGetValueW(RRF_RT_REG_MULTI_SZ)`는 다른 형을 1630으로 거부하고 끝 NUL을 덧붙여 주지만 **홀수 길이(63)는 그대로**, 0바이트는 4바이트 NUL로 돌려줍니다. .NET은 중간 빈 글자 뒤의 글자도 목록에 넣습니다(`[…],[],[EventLog-System]`) — 판독기마다 같은 값을 다르게 읽습니다 | 실험 ③ [확인됨] |
| K6 | **REG_EXPAND_SZ 함정**: `RegGetValueW`로 REG_SZ를 요청하면(RRF_NOEXPAND 없이) REG_EXPAND_SZ 값을 **환경 변수로 펼친 뒤 형 1(REG_SZ)로** 돌려줍니다. `sumun-collector-%NUMBER_OF_PROCESSORS%-0a1b2c3d` → `sumun-collector-8-0a1b2c3d`(올바른 이름 꼴). .NET `GetValue`도 펼칩니다 | 실험 ③ [확인됨] |
| K7 | 값 이름은 대소문자를 가리지 않습니다(`LastSessions`·`lastsessions` = 같은 값) | 실험 ③g [확인됨] |
| K8 | HKCU에 **64MiB 값이 280ms에 써집니다**(16MiB 52ms). 크기를 묻지 않고 통째로 읽는 판독기는 그만큼 메모리를 씁니다 | 실험 ④ [확인됨] |
| K9 | 일반 사용자는 HKCU 안에 **링크 키(REG_LINK)를 만들 수 있고** 같은 하이브를 가리키면 따라갑니다. HKCU 링크가 HKLM(일반 키·서비스 Parameters)을 가리키면 그 링크로 열기가 **5로 막힙니다**. 링크는 `REG_OPTION_OPEN_LINK` + `NtDeleteKey`로 지워집니다 | 실험 ⑤ [확인됨]. 막는 이유(사용자 하이브 → 기계 하이브 링크 차단)는 [추측] |
| K10 | 값을 쓴 직후 프로세스가 `FailFast`로 강제 종료돼도 **다른 프로세스가 그 값을 읽습니다**(Flush 없이). 즉 프로세스가 죽는 것(`taskkill /F`·패닉 중단)에는 `RegFlushKey`가 필요 없습니다. OS가 갑자기 꺼지면 아직 디스크에 안 간 쓰기는 잃을 수 있지만, 실시간 ETW 세션도 OS가 꺼지면 사라집니다 | 실험 ⑥ [확인됨: 프로세스 종료]. OS 꺼짐 때 잃음·세션 사라짐은 [추측] |
| K11 | 다른 프로세스가 값을 계속 바꿔 쓰는 동안 읽은 10,196번 중 **섞인 값 0번**(값 하나 쓰기는 원자적). 대신 "크기 질문 → 읽기" 사이에 값이 커져 **234(ERROR_MORE_DATA)가 24%**(2,479번) 났습니다 — 판독기가 234를 한 번만 다시 시도하면 실패하고, 끝없이 다시 시도하면 멈추지 않을 수 있습니다 | 실험 ⑦ [확인됨] |
| K12 | 키가 지워진 뒤 미리 열어 둔 핸들로 쓰면 **1018(ERROR_KEY_DELETED)**, Flush도 1018 | 실험 ⑧ [확인됨] |
| K13 | 지금 릴리스·디버그 수집기(2026-11-30 21:29~21:30 빌드)에는 레지스트리 API 글자(`RegOpenKeyExW`·`RegCreateKeyExW`·`RegSetValueExW`·`RegQueryValueExW`·`RegGetValueW`·`RegFlushKey`·`RegDeleteValueW`)와 `Parameters`·`CurrentControlSet`이 **모두 0**입니다(구현 전 기준선). 릴리스에 `StartServiceCtrlDispatcherW` 1·`ControlTraceW` 1. **릴리스에도 `sumun-collector-dbg`가 1** 있습니다 — `route::trace_name`이 두 앞머리 글자를 함께 가져서입니다(net3c J7의 이전 빌드는 0). 디버그 앞머리로 세션을 만드는 길은 `cfg!(debug_assertions)`로 꺼져 있습니다 | 실험 ⑨ [확인됨: 글자 셈], `src/core/route.rs:146`~`:148`, `src/core/etw.rs:252` [확인됨: 코드 읽기] |
| K14 | 지금 코드: 세션 이름은 `open()` 안에서 `StartTraceW` **뒤에** 정해지고 메모리 `made`에만 들어갑니다(`src/core/etw.rs:269`·`:278`·`:340`). `start`는 앱이 붙을 때 허브 `life` 잠금 안에서 불리고, 마지막 앱이 떠나면 `stop`(`src/core/collector.rs:395`~`:396`·`:495`~`:496`) — 일반 사용자 앱이 붙었다 떨어질 때마다 시작·멈춤이 한 번씩, 그러니 **기록 쓰기도 일반 사용자가 일으키는 횟수**가 됩니다(B19). 서비스 차례에는 "기록 정리" 자리가 아직 없습니다(`src/core/service.rs:216`~`:241`). 패닉이면 `abort`(`src/collector_main.rs:10`, `src/core/svc_win.rs:64`) — 세션이 남는 대표 길입니다 | [확인됨: 코드 읽기] |

## 1. 사례 표

심각도는 net-cases 기준을 따릅니다. 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우, 높음은 다른 사용자·악성 프로그램·같은 계정 이웃 서비스가 기록을 읽거나 꾸미거나 수집을 멈추는 경우, 중간은 오표시·자원·남는 것, 낮음은 그 밖입니다.

"자동" 열: ○ = 일반 권한 자동 테스트로 재현, △ = 일부만(판정 함수·가짜는 ○, 실제는 ✕), ✕ = 관리자·실제 서비스 등록·설치가 필요(사용자 실측).

용어: "서비스 SID" = `S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887`. "Parameters" = `HKLM\SYSTEM\CurrentControlSet\Services\sumun-collector\Parameters`. "기록 값" = 그 키 아래 지난 세션 이름을 담는 값(형식은 D-R6). "가짜 저장소" = 자동 테스트에서 레지스트리 대신 쓰는 시험 자리(읽기·쓰기 호출 기록, 실패 주입). "HKCU 시험 키" = `HKCU\Software\<시험 앞머리>-<무작위>`(실제 레지스트리 코드가 이상한 값을 어떻게 읽는지 볼 때). "가짜 제어기" = net3c-cases와 같음(세션 목록·StartTrace·STOP 호출 기록). 지금 코드에는 저장소 자리가 없습니다(K14) — 어떻게 둘지는 작업자가 정합니다.

### 1-0. 파일 전제 사례 중 레지스트리에는 해당 없는 것

| 원래 사례의 부분 | 레지스트리에서 | 이유 |
|---|---|---|
| C12 "덧붙이기(FILE_APPEND_DATA)·이름 바꾸기", LocalService 프로필·ProgramData·설치 폴더 후보 | 해당 없음 → 키 권한(KEY_SET_VALUE·KEY_CREATE_SUB_KEY·KEY_CREATE_LINK·WRITE_DAC·WRITE_OWNER·DELETE)으로 바꿔 R1·R2에 | 장소가 D-C4 (나)로 정해짐. 레지스트리 키에는 덧붙이기·이름 바꾸기 권한이 없음 |
| C13 정션·하드 링크·마운트 지점·"기록 파일 자리가 폴더"·확인과 열기 사이 폴더 바꿔치기 | 해당 없음(레지스트리에 정션·하드 링크 없음). 남는 것은 링크 키와 선점 — R4 | 일반 사용자는 Services 아래 키를 만들 수 없음(K2), HKCU 링크로 HKLM을 열 수 없음(K9) |
| C15 4GiB 성긴 파일·공유 위반(잠근 파일)·이름 중간에서 잘린 파일 | 해당 없음 → 큰 값(K8)·크기 경쟁 234(K11)·형·모양(K5)으로 바꿔 R7·R8에 | 레지스트리 값에는 성긴 저장·파일 잠금이 없고, 값 하나 쓰기는 반쪽이 남지 않음(K11) |
| C16 ⓓ "임시 파일 쓰기 중·바꾸기 직전·직후, 남은 임시 파일 ≤1" | 해당 없음 → "값 하나로 한 번에" 조건으로 바꿔 R11 ⓓ에 | 값 하나 쓰기는 원자적(K11 섞임 0, K10 강제 종료 뒤에도 남음). 단 여러 값에 나눠 적으면 그 사이는 원자적이지 않음 |
| C19 "디스크 가득", "서비스가 폴더를 스스로 만들면 ProgramData 상속 ACL" | "키 없음·쓰기 거부·키 지워짐(1018)·하이브 쓰기 실패"로 바꿔 R9에, 스스로 만들기는 R3(CREATOR OWNER 상속)에 | 레지스트리에도 같은 상속 함정이 있음(K1) |
| C24 "레지스트리 쓰기 API 글자 0" | "기록 값 쓰기만"으로 바뀜 → R12·R17의 글자 기대 | D-C4 이유 칸에 이미 적힘 |

### 1-1. 장소·권한(C12·C13 레지스트리판)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| R1 | 높음 | **Parameters 키의 권한**: "수집기만 쓸 수 있는 곳"(D-B5 (다))이 깨지는 모양 — Windows 관례대로 LOCAL SERVICE(`LS`)에 전체(K3 AppID), 서비스 SID에 전체(KA — WRITE_DAC·하위 키 만들기·링크 만들기 포함), 주인이 서비스 SID 또는 LS, AU·BU·IU·WD에 쓰기, 상속 가능한 CO ACE가 남음. LS·이웃이 쓸 수 있으면 기록을 꾸며 수집기가 LOCAL SERVICE 권한으로 남의 세션을 멈춤(C14·N23), 또는 지워서 남은 세션을 영영 못 치움 | 키 보안 설명자(SDDL 글자)를 받는 판정 함수(○): 쓰기 계열(KEY_SET_VALUE 0x2·KEY_CREATE_SUB_KEY 0x4·KEY_CREATE_LINK 0x20·DELETE·WRITE_DAC·WRITE_OWNER, 그리고 이를 포함하는 KA·KW·GA·GW)을 가진 주체 ⊆ {SY, BA, 서비스 SID}. 서비스 SID의 권한은 값 읽기·쓰기(0x1·0x2, 읽기 계열 KR)뿐 — 0x4·0x20·DELETE·WRITE_DAC·WRITE_OWNER 0. 주인 ∈ {SY, BA}. `LS`·`S-1-5-19`·`NS`·`AU`·`BU`·`IU`·`WD`·`CO`(상속 포함)에 쓰기 계열 0. 거부해야 할 입력: K3의 AarSvc 꼴(주인 서비스 SID + KA), AppID 꼴(LS KA), Services 기본 상속(`(A;CIIOID;KA;;;CO)`)이 그대로 내려온 판, `(A;;KA;;;S-1-5-80-4165…)`, `(A;;0x20006;;;LS)`. 긍정 전제: `O:BAG:SYD:PAI(A;;KA;;;SY)(A;;KA;;;BA)(A;;0x20003;;;S-1-5-80-4165…)(A;;KR;;;BU)` → 허용. 판정 함수가 틀리면 D-R5대로(추천이면 기록 못 씀과 같은 처리 — D-C5). 실제(✕): 설치 뒤 `Get-Acl` 글자가 위 기대대로, LS 시험 프로세스·일반 사용자가 `RegOpenKeyEx(KEY_SET_VALUE)`·`RegSetKeySecurity`·하위 키 만들기 → 각각 5, 서비스는 값을 씀 | ○(판정) / 실제 ✕ | C12·D-B5·H6·N38 | NET-3e(판정·시작 때 확인) + NET-5(키 만들기·ACL) |
| R2 | 치명 | **서비스 키 자체가 서비스에게 쓰기 가능**(새 사례): Parameters까지 권한을 닿게 하려고 설치기가 `Services\sumun-collector`에 상속(CI) ACE로 서비스 SID 쓰기를 주면, 수집기 프로세스가 **자기 `ImagePath`·`ObjectName`(→ LocalSystem)·`Security` 하위 키(서비스 SD)를 바꿀 수 있음** → 다음 시작부터 SYSTEM. 수집기는 남이 만든 ETW 이벤트를 해석하므로(B11 — 일반 권한 프로그램의 가짜 DNS 이벤트가 들어옴) 해석 결함 하나가 "일반 사용자 → SYSTEM"으로 이어짐. 이 PC에도 서비스 키에 서비스 SID 쓰기를 준 서비스가 3개 있음(K3) | 서비스 키 보안 설명자 판정 함수(○): `Services\sumun-collector`와 그 `Security` 하위 키에서 서비스 SID·LS·S-1-5-19·AU·BU·IU·WD의 쓰기 계열(R1 목록) 0, 주인 ∈ {SY, BA}. 긍정 전제: Services 기본 상속 그대로(BU KR, SY·BA KA)인 판은 허용, 서비스 SID에 `(A;CI;KA;;;…)`를 준 판은 거부. 시작 때 확인 결과가 틀리면 D-R5대로. 실제(✕): 서비스로 뜬 수집기 토큰으로 `RegOpenKeyEx(Services\sumun-collector, KEY_SET_VALUE)`·`KEY_CREATE_SUB_KEY`·`WRITE_DAC`·`WRITE_OWNER`·`DELETE` → 각각 5, `Services\sumun-collector\Security`도 5. 긍정 전제: 같은 토큰으로 Parameters의 `KEY_SET_VALUE`는 0 | ○(판정) / 실제 ✕ | C12·B27·B11 | NET-5(ACL) + NET-3e(시작 때 확인 — D-R5) |
| R3 | 높음 | **수집기가 키를 스스로 만듦 — CREATOR OWNER 상속**(새 사례, C10·C19의 레지스트리판): Parameters가 없을 때(설치 전·부분 제거) 수집기가 `RegCreateKeyEx`로 만들거나, 기록을 하위 키에 두면 새 키의 주인 = 수집기 토큰의 기본 주인(LOCAL SERVICE로 앎 — net3c J13)이고 Services의 `(A;CIIOID;KA;;;CO)`(K1)로 주인에게 전체 권한 → **LS 이웃 34개가 주인 권한으로 DACL을 다시 써서**(net3c J2) 기록을 꾸밈. 서비스 SID에 KEY_CREATE_SUB_KEY가 있으면 일어날 수 있음 | 가짜 저장소(○): Parameters 없음·기록 값 없음·하위 키 없음 각각에서 "키 만들기" 호출 0, 하위 키 만들기 0, 기록 값 쓰기 0, StartTrace 0, 붙은 앱이 정한 고정 줄을 2초 안에 받음(D-C5), 수집기 RUNNING 그대로. 다시 키가 생기면 다음 앱 연결에서 시작(긍정 전제). 릴리스 실행 파일 글자: `RegCreateKeyExW`·`RegCreateKeyW`·`RegCreateKeyTransactedW`·`RegSetKeySecurity` 0(지금 0 — K13), 긍정 전제: `RegOpenKeyExW` ≥1(지금 0). 실제(✕): Parameters를 지운 상태로 서비스 시작 → Parameters 여전히 없음, sumun 세션 0 | ○ / 실제 ✕ | C10·C19·D-C5 | NET-3e |
| R4 | 낮음 | **선점·링크 키**(C13 레지스트리판): 설치 전에 Parameters 자리를 남이 만들어 두거나, 그 자리에 링크 키(REG_LINK)를 둬서 수집기가 공격자 키를 읽고 쓰게 함. 일반 사용자는 Services 아래 아무것도 만들 수 없고(K2), HKCU에서 만든 링크로는 HKLM을 열 수 없음(K9) — **관리자만 가능**해 위협은 낮음. 남는 것: 옛 설치가 남긴 Parameters(옛 ACL·옛 값) | 관리자 아닌 위협은 해당 없음(K2·K9 [확인됨]). 옛 키는 R1 판정이 잡음(○ — 옛 ACL 글자 넣은 판 거부). 실제(✕, NET-5): 설치기가 기존 Parameters를 지우고 다시 만들거나 R1 기대를 확인하고, Parameters가 링크 키가 아님(`REG_OPTION_OPEN_LINK`로 열어 `SymbolicLinkValue` 없음) | △ / 실제 ✕ | C13·N22 | NET-5(설치 때 확인) |
| R5 | 높음 | **다른 장소로 물러남**: HKLM을 못 열 때 HKCU로 물러나면 서비스의 HKCU = `HKU\S-1-5-19` = **같은 계정 이웃 34개가 함께 쓰는 하이브**(K4) → 이웃이 기록을 꾸밈. 환경 변수·명령줄·ServiceMain 인자·실행 파일 옆 파일로 장소를 고르면 남이 장소를 고름. `%TEMP%`·LocalService 프로필 파일로 물러나면 C12의 구멍이 그대로 | 가짜 저장소(○): HKLM 열기가 2·5·1018·그 밖 오류일 때 다른 저장소(HKCU·파일·다른 경로) 호출 0, D-C5대로(StartTrace 0, 고정 줄). 장소를 정하는 입력이 없음 — 같은 실패에 환경 변수(`SUMUN_*`·`USERPROFILE`·`TEMP`)·ServiceMain 인자를 바꾼 판도 결과 같음(C3 방식). 릴리스 실행 파일 글자: HKCU 시험 키 앞머리·디버그 저장소 경로 글자 0(R17과 같이). 실제(✕): 서비스로 돌 때 `HKU\S-1-5-19`에 sumun 키·값 0 | ○ / 실제 ✕ | C12·C19·C3·C20 | NET-3e |

### 1-2. 값 형식과 해석(C14·C15 레지스트리판)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| R6 | 중간 | **기록 값 → 멈출 이름**(C14 그대로 + 레지스트리 형): C14의 입력 목록(디버그 이름·`EventLog-System`·`NT Kernel Logger`·대문자·PID 칸 이상·꼬리 7·9자·공백·NUL·같은 이름 둘·많은 줄)을 레지스트리 값으로 넣은 판, 그리고 **형이 다름**: 정한 형이 아닌 REG_SZ·REG_EXPAND_SZ·REG_BINARY·REG_NONE·REG_DWORD·REG_LINK(6)·정의 안 된 형(0x1234 — K5에서 그대로 써짐). **펼침**: REG_EXPAND_SZ `sumun-collector-%X%-0a1b2c3d`(서비스 환경에 X=1234) — REG_SZ로 요청하는 판독기는 펼쳐서 올바른 이름을 만들고 형도 1로 속임(K6). **값 이름**: 정한 이름 밖의 값(`sumun-collector-1-00000001`이라는 이름의 값 등)은 읽지 않음(D-R6 (가)일 때). 심각도는 C14의 높음에서 중간으로 낮춤 — 레지스트리로 정해져 쓸 수 있는 주체가 R1대로면 SY·BA·서비스 SID뿐이어서. R1이 깨지면 높음 | 이름 목록 함수(○): C14의 기대 그대로(릴리스는 `sumun-collector-<십진>-<소문자 16진 8자>`만, 디버그는 디버그 앞머리만). 형이 정한 형과 다르면 **값 전체를 믿지 않음**(멈춤 0, D-R1대로) — 형은 raw 질문의 형 번호로 판정, 펼침 0(같은 값을 RegGetValue REG_SZ 요청으로 읽어도 펼친 이름으로 멈춤 0). HKCU 시험 키로 실제 레지스트리 읽기 코드에 위 값을 넣은 판(○): 가짜 제어기 STOP 0번, 상태 칸 "망가짐" 1. 긍정 전제: 정한 형·정한 이름의 `sumun-collector-1234-0a1b2c3d` → STOP 1번 | ○ | C14·B16·B22·N23 | NET-3e |
| R7 | 중간 | **REG_MULTI_SZ 모양**(D-R6 (가)일 때 — C15 레지스트리판): 홀수 바이트 길이(63 — RegGetValue도 그대로 넘김, K5), 끝 NUL 둘 없음(RegGetValue가 덧붙여 주므로 판독기마다 다름), 중간 빈 글자(`a\0\0EventLog-System\0\0` — Win32는 목록 끝, .NET은 셋째로 읽음, K5), 0바이트·2바이트·4바이트 NUL, 마지막 글자 중간에서 끊김 | 정한 모양: 짝수 길이, 끝이 `\0\0`(또는 길이 0·`\0`·`\0\0` = 빈 목록 — 정상, 상태 칸 "망가짐" 0), 끝 전의 빈 글자 없음. 그 밖 모양은 **값 전체를 믿지 않음**(STOP 0번 — 빈 글자 뒤 `EventLog-System`도 0, D-R1대로). 반환된 길이를 넘어 읽음 0(시험: 길이 60 값 뒤 메모리에 올바른 이름을 둔 판 → STOP 0). ○(순수 함수 + HKCU 시험 키) | ○ | C15·K5 | NET-3e |
| R8 | 중간 | **크기·읽기 경쟁**: 관리자 실수·다른 판 설치가 64MiB 값을 씀(K8 — 써짐). "크기 질문 → 읽기" 사이에 값이 커지면 234(K11 — 경쟁 중 24%). 234에 끝없이 다시 시도하면 시작이 멈춤(SCM 1053), 한 번에 큰 버퍼를 잡으면 메모리 | 정한 상한(D-C6 16개 × 이름 최대 길이로 정한 바이트, 예 4KiB) 초과 크기면 **본문을 읽지 않고**(읽은 바이트 ≤ 상한) 값 전체를 믿지 않음(D-R1). 64MiB 값 → 100ms 안, 작업 집합 +1MiB 이하, STOP 0, 패닉 0(○ HKCU 시험 키). 234는 정한 횟수(예 3번)까지만 다시 시도, 그 뒤는 **"읽지 못함"**(R9 — 덮어쓰지 않음). 다른 스레드가 값을 100KiB↔1KiB로 계속 바꾸는 동안 읽기 1,000번 → 각 1초 안에 끝, 섞인 결과 0(K11 — 결과는 옛 값·새 값·읽지 못함 중 하나) | ○ | C15·K8·K11·N28 | NET-3e |
| R9 | 중간 | **"읽지 못함"과 "망가짐"을 섞음**(C19 레지스트리판): 키 없음(2)·거부(5)·키 지워짐(1018 — K12)·234 반복을 "망가짐"으로 보고 빈 목록으로 **덮어쓰면**, 다른 판·설치기 실수 순간에 진짜 이름을 지워 남은 세션을 영영 못 치움. 반대로 망가짐을 "읽지 못함"으로 보면 영영 시작 못함 | 가짜 저장소(○): 읽기 오류(2·5·1018·234 상한·그 밖)마다 → STOP 0, 기록 쓰기 **0**, StartTrace 0, 붙은 앱이 고정 줄(`start_failed_line` 류, 이유 번호가 "기록 못 씀"과 구별됨)을 2초 안에 받음, 수집기 RUNNING. 망가짐(R6·R7·R8)은 D-R1대로. 긍정 전제: 읽기가 다시 되면 다음 앱 연결에서 정리 → 시작 | ○ | C19·D-C5 | NET-3e |
| R10 | 낮음 | **이름 수 상한**(D-C6 (가) 구체화): 멈춤 실패가 쌓여 상한에 닿으면 새 세션 0. 상한을 넘는 값(17개 이상)은 수집기가 쓴 적 없는 값 | 가짜(○): 기록 16개(모두 STOP이 5로 실패) → StartTrace 0, 고정 줄(이유 번호 "상한"), 기록 16개 그대로. 15개 → 시작 1번(긍정 전제), 기록 16개. 16개 모두 이미 없는 세션(4201) → 정리 뒤 0개, 시작 1번(긍정 전제 — 상한은 남은 이름만 셈). 같은 이름 둘은 1개로 셈. 17개 이상인 값 → 값 전체를 믿지 않음(D-R1) | ○ | C14·D-C6 | NET-3e |

### 1-3. 쓰는 차례·멈춤·정리(C16·C17·C8 레지스트리판)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| R11 | 높음 | **쓰는 차례**(C16 ⓐ~ⓒ 그대로 + ⓓ 바꿈): 지금 코드는 StartTrace **뒤에** 이름이 생기고 메모리에만 있음(K14) — 그 사이 죽으면 아무도 모르는 세션(B20). 레지스트리에서 반쪽은 값 하나면 생기지 않지만(K11), 이름 수·이름을 다른 값에 나눠 적거나 "지우고 다시 쓰기" 두 번으로 바꾸면 그 사이에 죽을 때 반쪽 | ⓐ 가짜 StartTrace가 불리는 순간 가짜 저장소(또는 HKCU 시험 키)를 다시 읽으면 그 이름이 있음 ⓑ 기록 쓰기 실패(5·1018·그 밖) → StartTrace 0번, 고정 줄(D-C5) ⓒ STOP 성공·4201 뒤에만 이름이 빠짐, 그 밖 실패면 남음(C8) ⓓ **상태 바꿈마다 저장소 쓰기 1번**(값 하나) — 가짜 저장소를 쓰기 호출마다 끊어 본 판에서 남은 기록 = 바꾸기 전 전부 또는 바꾼 뒤 전부, 쓰기 사이에 "이름이 빠진 채 세션은 있음" 상태 0. 실제(✕): 앱이 붙은 직후 관리자 `taskkill /F` → 서비스 다시 시작 뒤 5초 안에 sumun 릴리스 앞머리 세션 0(B20·C16 그대로) | ○(가짜) / 실제 ✕ | C16·B20·D-B5·K10·K11 | NET-3e |
| R12 | 중간 | **Flush와 쓰기 횟수**: 프로세스가 죽는 것에는 Flush가 필요 없음(K10). 쓸 때마다 `RegFlushKey`를 부르면 일반 사용자 앱의 붙기·떨어지기(K14·B19 — 10초에 200번)가 **디스크 쓰기 폭주**가 됨. 반대로 OS가 갑자기 꺼질 때의 잃음은 세션도 사라져 해가 없음 [추측 — K10] | D-R2대로. 추천이면: 연결·끊기 200번(가짜 원천·가짜 저장소) → 저장소 쓰기 ≤ 시작 수 × 2(넣기·빼기), Flush 호출 0(○). 릴리스 실행 파일 글자 `RegFlushKey` 0(지금 0 — K13, 긍정 전제: `RegSetValueExW` ≥1). 실제(✕): 같은 폭주를 실제 서비스에 → 수집기 CPU 평균 2% 이하(B19·B21과 같은 기준), sumun 세션 ≤ 1 | ○ / 실제 ✕ | B19·C24·K10 | NET-3e |
| R13 | 중간 | **StartTrace 실패의 기록 처리**: 이름을 먼저 적었으니(R11 ⓐ) 실패한 시작의 이름이 남음. 183(같은 이름 세션이 이미 있음 — 남의 것, B16 ⓐ)을 "우리 것"으로 남겨 두면 다음 시작 정리에서 **남의 세션을 멈춤**. EnableTraceEx2·OpenTrace 실패 뒤 `fail`의 STOP이 실패하면 진짜 우리 세션이 남음 | 가짜(○): StartTrace 183 → 그 이름 STOP 0번, 기록에서 빠짐, 고정 줄(B21). StartTrace 그 밖 실패 → STOP 0번, 기록에서 빠짐. EnableTraceEx2·OpenTrace 실패 → STOP 1번, 성공·4201이면 빠짐, 그 밖이면 남음(다음 정리 대상). 빼기 쓰기 자체가 실패 → 이름 남음(해 없음: 다음 정리에서 4201로 빠짐), 패닉 0. 다음 서비스 시작 정리에서 183이었던 이름 STOP 0번(긍정 전제: 4201·성공 판의 이름은 다음 시작 전에 이미 빠져 있음) | ○ | B16·B21·C8 | NET-3e |
| R14 | 중간 | **멈춤과 지우기**(C8 그대로 + 레지스트리): STOP 성공인데 빼기 쓰기 실패(1018 — 제거 중 키 지워짐, K12)·STOP이 5(권한)·4201(남이 이미 멈춤 — B17) | C8 그대로. 더해: 빼기 쓰기 실패여도 서비스는 STOP 뒤 5초 안에 STOPPED(○ 가짜), 이름은 메모리·기록 어느 한쪽에라도 남음 — 다음 시작에서 다시 STOP(긍정 전제: 이번엔 4201 → 빠짐). 4201은 오류로 세지 않음, 5는 남김(R10 상한에 셈) | ○(가짜) / 실제 ✕ | C8·B17·K12 | NET-3e |
| R15 | 중간 | **정리 시점·범위**(C17 그대로 + C25 "기록 정리" 칸 + D-B6 (가)): 정리는 서비스 시작 때 확인(C2~C5) **뒤**, 파이프 **앞**. 정리가 지금 도는 세션을 멈추거나(정리를 여러 번 부르는 설계에서), 기록 안 된 sumun 세션·디버그 세션을 멈추면 N23. 이름 16개 STOP이 각 1초씩 걸리면 시작이 늦어 SCM 시간 제한(30초 — net3c J6)·STOP을 못 받음 | C17 그대로(기록된 것만 STOP 1번, 기록 안 된 `sumun-collector-999-deadbeef`·`sumun-collector-dbg-…`·`EventLog-System`은 0번). 더해(○ 가짜): 확인 실패면 기록 읽기·쓰기·STOP 각 0번(C25 그대로). 정리 중·뒤 언제든 **지금 돌고 있는 세션 이름에 대한 STOP은 원천 `stop` 밖에서 0번**. 가짜 STOP이 이름마다 1초 걸리는 16개 정리 중 STOP 제어가 오면 → 남은 이름은 시도하지 않고(기록에 남음) 2초 + 진행 중 1개 안에 STOPPED, START_PENDING 동안 checkpoint가 늘어남(SCM이 멈춘 것으로 보지 않음) | ○(가짜) / 실제 ✕ | C17·C25·C7·B22·N23 | NET-3e |
| R16 | 낮음 | **기록된 이름을 남이 다시 씀**(C18 그대로): 우리가 크래시한 사이 ETW 권한 있는 이웃이 기록된 이름으로 세션을 만들면 다음 시작에서 멈춤. 이름에 PID와 시간·주소 섞은 꼬리가 들어가 미리 맞히기는 어려움 [추측] | C18 그대로(D-C7 (가) — 이름만). 보고서에 "우리 이름을 흉내 낸 세션은 멈출 수 있음"을 적음 | ✕ | C18·B16·B17 | NET-3e |

### 1-4. 시험·디버그 저장소(C20 레지스트리판)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| R17 | 높음 | **시험 저장소 고르기가 릴리스로 샘**(C20 그대로 + 레지스트리): 시험은 HKLM에 쓸 수 없어 HKCU 시험 키·가짜 저장소를 씀 → 그 경로를 고르는 길(인자·환경 변수·ServiceMain 인자·실행 파일 옆 설정 파일)이 릴리스에 남으면 서비스가 남이 고른 키를 읽어 남의 세션을 멈추거나(R5), 이웃이 쓰는 HKCU를 씀 | 릴리스 실행 파일 글자: 시험 키 앞머리(작업자가 정한 글자)·`Software\sumun`·디버그 저장소 이름 0, 긍정 전제: `Parameters`·`CurrentControlSet\Services\sumun-collector` ≥1, `RegSetValueExW` ≥1(지금 모두 0 — K13). 릴리스에 그 인자·환경 변수를 준 직접 실행 → 종료 코드 4(SCM 아님 — 지금과 같음), HKCU 시험 자리 새 키 0. 디버그 저장소 ≠ 릴리스 저장소, 디버그 정리는 릴리스 앞머리를 STOP 0번·릴리스 정리는 디버그 앞머리 STOP 0번(C14). 주의: 지금 릴리스에도 `sumun-collector-dbg` 글자 1이 있으므로(K13 — trace_name) "디버그 앞머리 글자 0"을 이 사례의 검사로 쓰면 지금부터 실패함. 검사 대상은 **저장소 고르기 글자**로 함 | ○ | C20·B32·M16·M19 | NET-3e |
| R18 | 중간 | **디버그 `--etw`가 사용자 HKCU를 쓰는 경우**(D-R3 (나)일 때만): 디버그 수집기는 관리자(높은 무결성)로 돌고, 같은 사용자의 보통 프로세스(Medium)는 그 사용자 HKCU에 쓸 수 있음 → 일반 권한 프로그램이 기록에 이름을 넣어 관리자 수집기가 멈추게 함 | 디버그 기록에 `sumun-collector-1-00000001`(릴리스 앞머리)·`EventLog-System`·`NT Kernel Logger`를 넣은 판 → 가짜 제어기 STOP 0번, 디버그 앞머리 이름만 STOP(긍정 전제 1번). D-R3 (가)면 해당 없음(디버그는 메모리만 — 지금 동작) | ○ | B22·C14 | NET-3e |
| R19 | 낮음 | **시험 키 남김·실제 HKLM 건드림**: 시험이 HKCU 시험 키를 남기거나 같은 이름을 병렬 시험이 함께 써서 흔들림. 관리자 콘솔에서 `npm test`를 돌리면 실제 Parameters 경로를 여는 시험이 진짜로 씀 | 시험마다 다른 무작위 키, `npm test` 뒤 `HKCU\Software`에 시험 앞머리 키 0(긍정 전제: 시험 도중 그 키가 있었음 — 시험이 직접 확인). 시험 코드가 실제 Parameters 경로를 쓰기 권한으로 여는 호출 0(시험은 가짜·HKCU 시험 키만) | ○ | O19·C20 | NET-3e |

### 1-5. 설치·제거 쪽(배정 NET-5)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| R20 | 중간 | **제거·업데이트 순서**: 서비스 키를 지우면 기록도 지워짐(D-C4 이유). 수집기가 죽어 세션이 남은 상태(B20)에서 제거하면 이름을 아는 곳이 사라져 **다시 켤 때까지 영영 남음**. 업데이트가 Parameters를 지우고 다시 만들면 같은 일 | 실제(✕): 앱이 붙은 채 `taskkill /F`로 수집기를 죽인 뒤 제거 → 제거 끝 5초 안에 sumun 릴리스 앞머리 세션 0(제거기가 기록된 이름을 치우거나 서비스를 한 번 띄워 정리한 뒤 키를 지움). 같은 상태에서 업데이트 → 업데이트 뒤 첫 시작 5초 안에 0 | ✕ | B20·N14·N22 | NET-5 |
| R21 | 낮음 | **기록 읽기 권한**(정보): Services 상속으로 AU·BU가 기록 값을 읽음(K1) → 수집기 PID·세션 이름이 보임. 이름을 알아도 세션 제어는 ETW 자체 권한으로 정해짐(net3c J8 — 확인 못함) | D-R4대로. 추천이면 상속 그대로 두고 "읽기는 열려 있음"을 보고서에 적음. 판정 함수(R1)가 읽기 ACE는 거부하지 않음(긍정 전제: `(A;;KR;;;BU)` 판 허용) | ○(판정) | N38·B17 | NET-3e(판정) + NET-5 |

사례 수: 치명 1(R2) / 높음 5(R1·R3·R5·R11·R17) / 중간 10(R6·R7·R8·R9·R12·R13·R14·R15·R18·R20) / 낮음 5(R4·R10·R16·R19·R21). 합 21.

- 이전 사례와의 관계
  - C12 → R1·R2·R21(+ §1-0). C13 → R4·R3(+ §1-0). C14 → R6·R10. C15 → R7·R8(+ §1-0). C16 → R11·R12·R13(ⓓ는 §1-0). C17 → R15. C18 → R16. C19 → R9·R3·R5(+ §1-0). C8 → R14. C20 → R17·R18·R19. C25 "기록 정리" 칸 → R15. C24의 레지스트리 글자 → R12·R17.
  - B16 → R13(183)·R16. B17 → R14(4201)·R16. B20 → R11·R20. B22 → R17·R18.
  - 새 사례: R2(서비스 키 자체 쓰기), R3(CREATOR OWNER 상속), R5(HKCU = 이웃 하이브), R9(읽지 못함 ≠ 망가짐), R12(Flush·쓰기 횟수), R13(183 이름 처리), R20(제거 순서).

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-R1 | 기록 값을 **믿을 수 없을 때**(형 다름·모양 틀림·상한 초과·17개 이상 — R6~R8·R10)에 어떻게 하나. "읽지 못함"(R9)과는 따로 | (가) 멈춤 0, 값을 빈 목록으로 덮어쓰고 계속(C15 기대 "다음 쓰기는 새 내용으로" 그대로) / (나) 멈춤 0, 값을 그대로 두고 새 세션을 시작하지 않음(고정 줄) — 사람이 고칠 때까지 | (가) | 이 값을 쓸 수 있는 것은 R1대로면 SYSTEM·관리자·수집기뿐이라, 망가짐은 공격보다 실수(손 편집·다른 판)입니다. (나)는 그때마다 제품이 영영 멈춥니다. (가)로 잃는 것은 "읽을 수 없던 이름의 세션이 다시 켤 때까지 남을 수도 있음"뿐이고, 그 세션은 소비자가 없어 커널 버퍼(지금 설정 최대 4MiB [추측])만 씁니다. 단 **읽기 오류는 덮어쓰지 않습니다**(R9) — 잠깐의 오류로 진짜 이름을 지우지 않게 |
| D-R2 | 기록을 쓸 때 `RegFlushKey`(디스크에 바로 내리기)를 부르나(R12) | (가) 부르지 않음 / (나) 쓸 때마다 부름 | (가) | 수집기가 죽어도 값은 남습니다(K10 [확인됨]). Flush 없이 잃는 것은 OS가 갑자기 꺼질 때뿐인데, 그때는 세션도 사라집니다. 앱 붙기·떨어지기는 일반 사용자가 일으킬 수 있어(K14) 매번 Flush하면 디스크 쓰기 폭주의 문이 됩니다 |
| D-R3 | 디버그 `--etw`(관리자 실측용) 수집기는 지난 이름을 어디에 두나(R17·R18) | (가) 지금처럼 메모리만 — 디버그가 죽어 남은 세션은 `logman stop`으로 손으로 치움 / (나) 실행한 사용자의 HKCU 고정 키(디버그 앞머리만 정리) / (다) Parameters의 다른 값 | (가) | 디버그는 개발자 도구라 새 저장소를 더하면 새 공격면(R18 — 관리자 수집기가 보통 프로그램이 쓴 값을 읽음)만 늘어납니다. (다)는 설치 전에는 키가 없고, 디버그가 릴리스 기록 옆에 쓰게 되어 섞임(B22)의 길이 생깁니다. 저장소 코드 자체는 가짜 저장소·HKCU 시험 키로 자동 시험합니다 |
| D-R4 | 기록 값 읽기를 모든 사용자에게 열어 두나(R21) | (가) Services 상속 그대로(AU·BU 읽기) / (나) Parameters 상속을 끊고 SY·BA·서비스 SID만 읽기 | (가) | 이름과 PID는 비밀이 아닙니다(서비스 PID는 누구나 봄). 이름을 알아도 세션을 멈추거나 읽는 권한은 ETW가 따로 정합니다. 상속을 끊으면 설치기(NET-5)가 할 일과 틀릴 곳만 늘어납니다 |
| D-R5 | 서비스 시작 때 **키 권한을 스스로 확인**하나(R1·R2) | (가) 확인 — Parameters 주인·쓰기 주체(R1)와 서비스 키 자체에 쓰기가 없음(R2)을 보고, 틀리면 "기록 못 씀"과 같이 세션을 시작하지 않음(고정 줄, 이유 번호 따로) / (나) 설치기를 믿음(NET-5 시험으로만 확인) | (가) | NET-3c에서 계정·특권을 토큰으로 스스로 확인한 것(D-B10 (가))과 같은 이유입니다 — 설치기 실수·옛 설치·손 편집은 다시 띄워도 고쳐지지 않고, 이 PC에도 서비스 키에 서비스 쓰기를 준 서비스가 3개 있습니다(K3). 특히 R2는 SYSTEM으로 가는 길이라 두 겹이 낫습니다. 판정은 SDDL 글자를 받는 순수 함수라 일반 권한으로 시험됩니다 |
| D-R6 | 기록 값의 형식(R6·R7) | (가) 정한 이름의 값 **하나**, REG_MULTI_SZ / (나) 이름마다 값 하나(값 이름 = 세션 이름) / (다) 값 하나, REG_SZ에 줄바꿈 | (가) | 값 하나 쓰기는 한 번에 바뀌어 반쪽이 없습니다(K11). (나)는 넣기·빼기가 각각 원자적이지만 Parameters의 **아무 값 이름**이나 정리 후보가 되어 이름 검사가 더 중요해지고, 값 이름 대소문자가 섞입니다(K7). (다)는 파일 때의 줄 나누기 문제가 그대로 옵니다. (가)는 모양 규칙(R7)을 엄격히 지키면 됩니다 |

## 3. 배정 요약

- NET-3e: R1(판정·시작 때 확인)·R2(시작 때 확인)·R3·R5~R19·R21(판정).
- 걸치는 것
  - NET-5(설치·제거): R1·R2의 실제 키 만들기와 ACL(서비스 SID에 Parameters 값 읽기·쓰기만, 서비스 키에는 쓰기 없음, 주인 SY·BA), R4(옛 키·링크 키 확인), R20(제거·업데이트 순서), R21의 실제 ACL.
  - 관리자 실측(서비스 등록 뒤): R1~R3·R5·R11·R12·R14·R15의 "실제" 부분.
- 사례 재배정: 없음(C12~C19·C8·C20·B16·B17·B20·B22를 레지스트리로 구체화만 함). net3c-cases의 C12·C13·C16·C19 일부는 §1-0으로 "해당 없음" 처리 — 그 판단을 NET 보고서 결정 항목에 올리기를 권함(O28·O93: 파일 장소 기대를 레지스트리 기대로 바꿈). 새 사례 R2·R3·R5·R9·R12·R13·R20은 NET-3e(R20만 NET-5).
- C14의 심각도를 R6에서 높음 → 중간으로 낮춤(기대는 그대로, 이유: 쓰기 주체가 R1로 좁혀짐). R1이 깨지면 높음으로 봄 — 이것도 보고서 결정 항목에 올리기를 권함(O93).

### 일반 권한으로 자동 판정할 수 있는 것

- 전부 ○: R3(가짜 저장소 + 릴리스 글자), R5(가짜 저장소·환경 변수 판), R6·R7·R8(순수 함수 + HKCU 시험 키 — 이상한 형·모양·64MiB·경쟁 쓰기 스레드), R9, R10, R13, R17(릴리스 글자·직접 실행), R18(D-R3 (나)일 때), R19.
- 판정 함수·가짜로 ○, 실제는 ✕: R1·R2(SDDL 판정 함수 — K1·K3의 실제 SDDL 글자를 시험 입력으로 쓸 수 있음), R11(쓰는 차례·끊어 본 판), R12(쓰기·Flush 횟수), R14, R15(정리 범위·시간·지금 세션), R21(판정).
- ✕만: R16, R20. 그리고 각 사례의 "실제" 부분.
- "없음"을 보는 검사의 긍정 전제: R1 허용 SDDL, R2 기본 상속 판 허용·Parameters 쓰기 0, R3 다시 키가 생기면 시작·`RegOpenKeyExW` ≥1, R6 올바른 이름 STOP 1번, R7 빈 목록 정상, R9 읽기 회복 뒤 시작, R10 15개·4201 판 시작, R12 `RegSetValueExW` ≥1, R13 4201·성공 판은 빠짐, R14 다음 시작 4201로 빠짐, R15 기록된 것 STOP 1번(C17), R17 `Parameters` 글자 ≥1, R18 디버그 이름 STOP 1번, R19 시험 도중 키 있음, R21 읽기 ACE 허용.
- HKCU 시험 키를 쓰는 시험은 K5~K12를 다시 재는 셈이므로, 이 실험 스크립트를 커밋하지 않는다면 작업자 시험이 그 근거가 됩니다.

## 4. 한계

- 관리자·LOCAL SERVICE·실제 서비스로는 실험하지 않았습니다. 다음은 [추측]이며 관리자 실측이 필요합니다.
  - LOCAL SERVICE 서비스 토큰의 기본 주인(R3의 위험 크기 — net3c J13과 같음), 서비스 SID 토큰이 Parameters에 실제로 쓸 수 있는지(ACL만으로는 무결성 등 다른 검사가 있을 수 있음)
  - `HKU\S-1-5-19`의 실제 ACL(K4 — 읽지 못함)
  - OS가 갑자기 꺼질 때 레지스트리 쓰기를 잃는지, 실시간 세션이 다시 켤 때 사라지는지(K10·D-R2의 근거 일부)
  - 같은 값을 아주 많이 다시 써도 하이브 파일이 끝없이 커지지 않는지(R12) — 보지 않았습니다
  - ETW 세션 제어 권한(net3c J8) — R16·R21의 피해 범위
- 링크 키가 HKLM을 못 여는 이유(K9)는 "사용자 하이브 → 기계 하이브 링크 차단"으로 보지만 확인하지 않았습니다. 관리자가 HKLM 안에 만든 링크는 시험하지 않았습니다(관리자 = 이미 모든 권한).
- 실험 ⑦의 원자성(섞임 0)은 64비트 PowerShell 두 프로세스, 값 크기 ~2KiB·~170바이트로 본 것입니다. 크기가 아주 큰 값·다른 API(Nt 계열)는 보지 않았습니다.
- 실험 ①의 "서비스 SID 쓰기 ACE" 셈은 SDDL 글자 정규식이라 0x 숫자 권한 중 읽기뿐인 것도 쓰기로 셌을 수 있습니다(63·3은 상한으로 보십시오). 예시 줄(AarSvc·AppID)은 글자로 확인한 KA입니다.
- 릴리스 글자 검사(K13)는 ASCII 셈이라 UTF-16 상수·동적 적재는 놓칩니다. 구현 뒤 다시 봐야 합니다.
- 32비트 빌드·WOW64 레지스트리 방향 바꾸기는 보지 않았습니다(`SYSTEM` 아래는 방향 바꾸기 대상이 아니라고 압니다 [추측]). Mac은 해당 없음.
- 실험 스크립트는 커밋하지 않았습니다. 실측 근거로 인용하려면 작업자가 `[NET-3e] 실측` 커밋으로 남겨야 합니다(O55). 첫 실행의 방법 결함(②의 경로 쪼개짐)은 위에 적었습니다.
