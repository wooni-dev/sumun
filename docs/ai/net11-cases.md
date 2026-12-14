# NET-11 사례 — 업데이트(다시 설정) 뒤에도 새 설치와 같은 서비스 등록 값

> 별도 컨텍스트 검토 에이전트가 작성(O10, 2026-12-14). 작업자의 해결안은 받지 않음.
> **결정(자율 승인 — 사용자 사후 검토, NET 보고서 결정 항목)**: D-G1 (다) — NET 보고서 결정 7의 추천 (가)("다시 설정에도 null")에서 **바꿈**: 검토 G1(늘 null이면 업데이트가 남은 그룹을 되돌리지 못해 `matches` "그룹" 실패에 갇힘). D-G2 (가), D-G3 (나 — 관리자 실측은 NET-5k로), D-G4 (가), D-G5 "새 공격면 아님". 적용은 progress.md "[NET-11] 계획".

## 알려진 사실
- F1 [확인됨: 코드] `src/core/svc_setup_win.rs` `create`는 CreateServiceW에 그룹 null·태그 null·의존 null·비밀번호 `""`. `reconfigure`는 ChangeServiceConfigW에 그룹 `""`·태그 null·의존 `multi_wide(&[])`(`\0\0`)·계정 `ACCOUNT`·비밀번호 `""`·표시 이름.
- F2 [확인됨: 문서] ChangeServiceConfigW lpLoadOrderGroup: "Specify NULL if you are not changing the existing group. Specify an empty string if the service does not belong to a group." lpDependencies도 같은 꼴(NULL = 안 바꿈, 빈 글자 = 의존 없음). lpPassword: LocalService면 빈 글자. https://learn.microsoft.com/en-us/windows/win32/api/winsvc/nf-winsvc-changeserviceconfigw
- F3 [확인됨: 문서] CreateServiceW lpLoadOrderGroup: "Specify NULL or an empty string if the service does not belong to a group." https://learn.microsoft.com/en-us/windows/win32/api/winsvc/nf-winsvc-createservicew
- F4 [확인됨: 코드] `read_back`은 `from_pwstr(lpLoadOrderGroup)`(null도 `""`), `matches`(`svc_install.rs`)는 `group == ""`만 봄 → **다시 읽어 확인하는 코드는 값 없음과 빈 값을 구별 못 함**. SCM 자체도 둘을 똑같이 보임(X2).
- F5 [확인됨: 코드] 서비스 SD(`svc_plan.rs`)에서 SERVICE_CHANGE_CONFIG(DC)는 BA만 — SCM으로 Group을 바꿀 수 있는 쪽은 관리자뿐. Services 키 쓰기도 관리자·SYSTEM [추측: 기본 ACL].
- F6 [확인됨: progress.md NET-5h E869] 업데이트 전후 달랐던 값은 Group 하나. DependOnService·DependOnGroup 유무를 따로 기록했는지는 [추측].
- F7 [확인됨: X1] 이 PC에도 빈 Group 값 서비스 2개(RtkAudioUniversalService, vwifibus), 없음 401, 이름 있음 346. 빈 값과 없는 값의 뜻은 같음(그룹 없음) [추측: F2·F3, `sc qc` 표시 같음].

## 사례 표
| ID | 심각도 | 무엇이 잘못되나 | 기대(입력 → 결과) | 시험 방법 |
|---|---|---|---|---|
| G1 | 중 | 그룹 칸을 늘 null로 바꾸면 업데이트가 **되돌리는 힘**을 잃음 — Group이 "X"로 바뀌어 있으면 업데이트가 못 고치고 `matches` "그룹" 실패가 업데이트마다 반복(제거 뒤 새 설치 전까지 갇힘) | 기존 Group="X"에서 업데이트 → (가) 그룹 없음으로 되돌아가 맞춰 보기 통과, 또는 (나) 실패로 남기기로 결정했다면 기록·메시지 "그룹". 조용히 "X"가 남은 채 성공은 안 됨 | 가짜 OS·순수 함수(일반 권한) / 실제 SCM은 관리자(`sc config sumun-collector group= X` 뒤 업데이트) |
| G2 | 중 | 다시 읽기가 없음·빈 값을 구별 못 해(F4) `read_back`·`matches`로 수정 성공을 증명하면 고치기 전에도 통과(거짓 green) | 업데이트 뒤 서비스 키 `RegQueryValueExW("Group")` → 2(없음), 새 설치 뒤도 같음. **긍정 전제**: 같은 읽기가 vwifibus는 "있음, 길이 0", Spooler는 "SpoolerGroup" | 읽기·긍정 전제는 일반 권한(X1) / 수집기 키는 관리자 설치·업데이트(E869 재실측) |
| G3 | 중 | 값 하나만 비교하면 고친 뒤 다른 값이 생기거나 사라지는 것(DependOnService 남음·빈 REG_MULTI_SZ·Tag·Description)을 놓침 | 새 설치 뒤·업데이트 뒤 `Services\sumun-collector` 키의 (이름, 형, 바이트) 집합이 같음(뺄 것은 문서로 정한 것만). **긍정 전제**: 비교기가 일부러 다른 값 하나를 차이로 잡음 | 비교기는 일반 권한 / 실제 키는 관리자 |
| G4 | 중 | 의존 칸도 null로 바꾸면 G1과 같은 이유로 되돌리는 힘을 잃음(`matches` "의존 서비스"가 잡아 실패로 끝남) | 기존 DependOnService="Spooler"에서 업데이트 → 의존 없음으로 되돌아가 통과(또는 결정 기록한 실패). 새 설치·업데이트 모두 DependOnService·DependOnGroup 없음(G3 집합 비교) | 가짜 OS 일반 권한 / 실제 관리자 |
| G5 | 저 | 이름 있는 그룹이 남거나 들어가면 다른 서비스 시작 순서에 영향(+그룹 의존, ServiceGroupOrder) [추측]. 쓸 수 있는 쪽은 관리자뿐(F5) | 설치기는 이름 있는 그룹을 쓰지 않음 — 상수 "", 어느 경로에서도 값을 받지 않음. 설치·업데이트 뒤 SCM 표시 "", 레지스트리 Group 없음(G2) | 상수·소스 검사(일반 권한) |
| G6 | 저 | 해결책으로 레지스트리 Group 값을 직접 지우면 새 쓰기 경로(SCM DB와 잠시 다름, 경로 실수, 링크·WOW64, 지우기 실패에도 성공) | 쓴다면: 대상 하나, KEY_WOW64_64KEY·링크 거부, 0·2면 통과 그 밖 설치 실패, 지운 뒤 G2로 없음 확인. **긍정 전제**: 지우기 실패(5) 주입 → 설치 실패 | 가짜 OS / 실제 관리자. 새 공격면 판단 필요 |
| G7 | 저 | "먼저 읽고 조건부"(비었으면 null, 아니면 "")는 읽기와 바꾸기 사이 경쟁(TOCTOU) — 그 사이 관리자가 그룹을 바꾸면 값이 남음. 그룹이 있던 경우 고쳐도 빈 Group 값이 남아 새 설치와 다름 | 경쟁으로 남은 값은 `matches`가 "그룹"으로 실패(fail-closed). 이 길을 택하면 "고친 경우 빈 값이 남을 수 있음"을 결정 항목에. **긍정 전제**: 가짜 OS가 첫 읽기 "", 다시 읽기 "X"면 실패 | 가짜 OS 일반 권한 |
| G8 | 정보 | 비밀번호 칸 `""`는 LocalService에 맞음(F2). null로 바꾸면 계정이 바뀌는 업데이트에서 옛 비밀번호가 남을 수 있음 [추측]. 표시 이름·계정 칸은 값을 넘겨 되돌리는 힘이 있음 | NET-11 수정은 비밀번호·계정·표시 이름·ImagePath·종류 칸을 건드리지 않음(비밀번호 `""` 그대로). 소스 검사로 그룹 칸 말고 인자 차이 없음 | 소스·가짜 OS 일반 권한 |
| G9 | 저 | 회귀: 기존 `test/net/net5j_setup.rs`(group="x"면 실패)·net5c "업데이트는 다시 설정, 새로 만들지 않음"(D-I6)이 깨짐. 같은 값을 만들려고 DeleteService + CreateService로 바꾸면 I21·D-I6이 다시 열림 | 업데이트는 `reconfigure` 1회·`create` 0회. group="x"를 읽으면 "그룹"으로 실패 | 기존 회귀 테스트(일반 권한) |

## 결정 표
| ID | 질문 | 선택지 | 추천 | 이유 |
|---|---|---|---|---|
| D-G1 | 업데이트의 그룹 칸 | (가) null + `matches`가 남은 그룹을 실패로 / (나) `""` 유지 + 레지스트리에서 직접 지움(G6) / (다) 먼저 읽어 비었으면 null, 아니면 `""`(G7) / (라) 그대로, "같은 뜻"으로 문서화 | **(다)** | 보통 업데이트는 새 설치와 같은 키(값 없음). 누가 그룹을 넣어 두었으면 SCM 공식 경로로 되돌림(G1). 새 레지스트리 쓰기 경로 없음(G6). 경쟁은 맞춰 보기가 실패로 막음. (가)는 G1처럼 영구 실패에 갇힐 수 있음 |
| D-G2 | 의존 칸도 같은 처리? | (가) 그대로 `\0\0` / (나) 조건부 / (다) null | **(가)**, G3 집합 비교로 확인 | E869에서 차이 없음(F6). 관리자 재실측에서 DependOn* 값이 보이면 (나) |
| D-G3 | "같은 등록 값"을 무엇으로 증명? | (가) read_back·matches / (나) 레지스트리 값 집합 비교(관리자 실측) + 그룹 없음 읽기(긍정 전제) | **(나)** | read_back은 없음·빈 값을 구별 못 함(F4·X2) |
| D-G4 | 설치기 안에서 레지스트리로 "Group 없음" 확인(I9 확장)? | (가) 안 함 / (나) 새 읽기 경로 | **(가)** [추측] | 뜻이 같은 모양 차이로 설치를 실패시키는 것은 득보다 실(F7). 이름 있는 그룹은 `matches`가 잡음 |
| D-G5 | 새 공격면? | (다)·(가)는 새 입력·쓰기 경로 없음 / (나)는 새 레지스트리 쓰기 | (다)면 "새 공격면 아님"을 보고서 결정 항목에 | O92 |

## 실험 기록 (일반 권한, 읽기만)
- X1: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net11-review\group-shapes.ps1`
  ```
  absent=401 empty=2 named=346
  empty: RtkAudioUniversalService,vwifibus
  named(first 3): 3ware=SCSI miniport,ACPI=Core,AcpiDev=Extended Base
  --- reg query RtkAudioUniversalService /v Group
  HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\RtkAudioUniversalService
      Group    REG_SZ
  --- sc qc RtkAudioUniversalService (LOAD_ORDER_GROUP)
  LOAD_ORDER_GROUP   :
  --- reg query Spooler /v Group
  HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\Spooler
      Group    REG_SZ    SpoolerGroup
  --- sc qc Spooler (LOAD_ORDER_GROUP)
  LOAD_ORDER_GROUP   : SpoolerGroup
  ```
- X2 (대화 안에서 실행 — 원문): `reg.exe query "HKLM\SYSTEM\CurrentControlSet\Services\wuauserv" /v Group; "exit=$LASTEXITCODE"; (sc.exe qc wuauserv | Select-String 'LOAD_ORDER_GROUP').ToString().Trim()`
  ```
  ERROR: The system was unable to find the specified registry key or value.
  exit=1
  LOAD_ORDER_GROUP   :
  ```
  → SCM(`sc qc`)은 없음·빈 값을 똑같이 `""`로 보임, 레지스트리 읽기는 구별 [확인됨].
- X0: `reg query "HKLM\SYSTEM\CurrentControlSet\Services\sumun-collector"` → 키 없음(지금 수집기 설치 안 됨) [확인됨].

## 사례 수 합계
사례 9(G1~G9): 중 4(G1~G4), 저 4(G5~G7·G9), 정보 1(G8). 결정 5(D-G1~D-G5). 일반 권한 몫은 가짜 OS·순수 함수·소스·읽기, 실제 키 값(G1~G4·G6)은 관리자 실측(NET-5k)이 필요.
