# [NET-5f] 보안 사례 — Security 하위 키 판정 고침(결함 K-D1)

- 출처: 2026-12-12, 별도 컨텍스트 보안 검토 에이전트(O10·O59). NET-5f는 보안·차단 규칙(키 권한 판정 `judge_keys`의 Security 몫)을 바꾸므로 사례를 새로 받았다.
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net3f-cases.md`(전체), `docs/ai/net5b-cases.md`(전체), `docs/ai/net5-cases.md`(P1·P10·P13·I12·I19·I33·D-I2·D-I11 줄), `docs/ai/net3e-cases.md`(R1·R2·R3 줄), `src/core/key_acl.rs`, `src/core/reg_store.rs`, `src/core/svc_acl.rs`, `src/core/svc_query_win.rs`, `src/core/svc_win.rs`, `src/core/svc_plan.rs`, `src/core/svc_install.rs`(설치·업데이트·제거 차례 `fix_params`~`uninstall`), `src/core/svc_setup_win.rs`(함수 목록·SD 걸기 줄만 grep), `src/core/trace_record.rs`, `src/core/service.rs`(`check_args`·`check_token`·`run` 줄 grep).
  - 읽지 않은 것: progress.md, docs/for-me/ 전체, method-feedback.md, 커밋 본문, `test/` 폴더.
  - 작업자가 전한 사실(NET-5d 관리자 실측 — 검토자는 다시 재지 않음): 실제 설치의 서비스 키·`Security`·`Parameters` SDDL, 서비스 SD의 SACL, 서비스 토큰이 `Security`를 READ_CONTROL로 못 열어 늘 0x2000_0005, SD에 `(A;;DC;;;IU)`를 더하면 0x2000_0006·되돌리면 0x2000_0005. 아래 K1이 그것이다.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적고, 추천은 결정 표(§2)에만 둔다. 기대가 결정에 달린 사례는 "D-Tn대로"로 적고 선택지마다 결과를 적었다.
- 이 문서는 net3f **F11·F12·F13·F15·F17·F18·F20**과 net3e **R2**의 Security 몫, net5b **S12·S14·S15**를 이어 쓴다. **F12의 기대("Security 보안 설명자 읽기가 5 → 판정 실패")를 바꾸는 일이 이 노드의 핵심**이다 — O93대로 원래 기대·바꾸는 이유를 남기고 큰 단위 보고서 결정 항목에 올릴 것(§3).
- 실험 스크립트(일반 권한. HKLM은 **열기 시도와 읽기만** — 요청한 권한은 READ_CONTROL·KEY_QUERY_VALUE·KEY_ENUMERATE_SUB_KEYS·0·MAXIMUM_ALLOWED, 쓰기 비트 요청 0. SCM은 SC_MANAGER_CONNECT·서비스 READ_CONTROL로 SD 질의만. 바꾸는 것은 `HKCU\Software\sumun-net5f-review-<무작위 8자>` 아래뿐이고 끝에 모두 지움. 서비스 만들기·바꾸기·시작·멈춤 없음, 바깥 연결 없음, 관리자 요청 없음. **커밋하지 않았다** — 근거로 인용하려면 작업자가 `[NET-5f] 실측` 커밋으로 남겨야 한다, O55):
  - `scripts/probe/net5f-review/net5f-probe.ps1`(UTF-8 BOM) — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5f-review\net5f-probe.ps1`
    - Ⓐ `Services` 아래 모든 서비스 키를 열거해 `Security` 하위 키가 있는지(부모 열거 — 열지 않고), 있으면 일반 사용자로 READ_CONTROL·KEY_QUERY_VALUE·접근 0·MAXIMUM_ALLOWED·KEY_ENUMERATE_SUB_KEYS 열기 결과, 읽히면 주인·DACL 모양, 그 키의 `Security` 값(서비스 SD 원본)을 SDDL로 바꿔 SCM이 지금 돌려주는 SD(`QueryServiceObjectSecurity`, 주인·DACL)와 비교. 서비스 SID 계산 자기 확인(`sumun-collector` → 코드의 `SERVICE_SID`와 같음).
    - Ⓑ HKCU 시험 키: OWNER RIGHTS ACE로 주인의 숨은 권한(RC·WRITE_DAC)을 없애 ⓐ 값 쓰기만 되고 READ_CONTROL은 안 되는 키(`wdc`) ⓑ DELETE 말고 아무것도 안 되는 키(`opaque`) ⓒ 하위 키 만들기만 되는 키(`lc_only`) ⓓ 다 되는 키(`readable`)를 만들고 비트마다 열어 봄. `Security`라는 이름의 **링크 키**를 `readable`로 향하게 만들어 따라 열기·`REG_OPTION_OPEN_LINK` 열기·부모 열거를 비교. 정리.
  - 실행 3번. **방법 결함·고침(O76)**: 1회차는 C# 메서드 `Hkcu`가 같은 클래스의 필드 `HKCU`와 PowerShell에서 대소문자 무시로 겹쳐 "메서드 없음"으로 Ⓑ가 실행 안 됨(Ⓐ는 돌았으나 출력 전에 멈춤) → 이름을 `RunHkcu`로. 2회차는 전부 돌았으나 링크 키와 대상 키에 **같은 SD**를 줘서 따라 열기가 대상을 열었는지 구별이 안 됨 → 3회차에서 링크 키 SD에 `(A;;KR;;;WD)`를 더하고, 따라 연 핸들에서 `SymbolicLinkValue` 값이 있는지 보게 고침(그 때문에 따라 열기 권한에 KEY_QUERY_VALUE를 더함). Ⓐ 줄은 2·3회차가 같은 값(3회차는 `scan`·`value_vs` 줄만 걸러 봄).
  - 출력 요지(원문 줄, 이 PC 사용자 SID는 `ME`, 긴 줄은 줄임):
    ```
    0.integrity = Mandatory Label\Medium Mandatory Level
    A.scm=ok
    A.sid_selfcheck sumun-collector=S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887
    A.scan keys=791 enum_fail=0 security_exists=187 rc_ok=154 rc_fail=33 qv_ok=154 own_sid_in_dacl=1 protected_SY_BA_only(readable)=0
    A.rc_fail_code 5 x33
    A.denied_combo qv=5 zero=5 max=5 enum=5 scm_rc=ok x33
    A.denied_names AarSvc_4c4d4a5@2026-12-11 BcastDVRUserService_4c4d4a5@2026-12-11 … (사용자별 서비스 `_4c4d4a5` 24개 — 모두 2026-12-11)
                   CoworkVMService@2026-09-29 EventLog@2026-09-20 Intel(R) TPM Provisioning Service@2026-09-20 jhi_service@2026-09-20 MDCoreSvc@2026-12-11
                   SCardSvr@2026-09-20 StiSvc@2026-09-20 VSInstallerElevationService@2026-11-13 WdAiNisDrv@2026-10-28
    A.readable_shape x133 O:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-…)
    A.readable_shape x5 O:SYD:AI(A;ID;KA;;;SY)(A;CIIOID;GA;;;SY)(A;ID;KR;;;BA)(A;CIIOID;GXGR;;;BA)(A;ID;KR;;;BU)(A;CIIOID;GXGR;;;BU)
    A.readable_shape x3 O:SYD:AI(A;ID;KR;;;LS)(…;GR;;;LS)(A;ID;KR;;;NO)(…)(A;ID;KR;;;NS)(…)(A;ID;KA;;;SY)(…)(A;ID;KR;;;BU)(…)
    A.readable_shape x1 O:SYD:AI(A;CIID;KA;;;SY)(A;CIID;KA;;;S-1-5-80-956008885-…)(A;CIID;KR;;;BA)(A;CIID;KR;;;BU)
    A.value_vs_scm equal=146 differ=0 scm_unreadable=7
    A.sumun service_key rc=2 security rc=2 qv=2 params rc=2
    A.sumun scm_sd=open=1060
    B.case[wdc]      create=0 | QV=5 SV=0 CS=5 EN=5 NO=5 CL=5 DE=0 RC=5 WD=5 WO=5 | zero=5 max=0
    B.case[opaque]   create=0 | QV=5 SV=5 CS=5 EN=5 NO=5 CL=5 DE=0 RC=5 WD=5 WO=5 | zero=5 max=0
    B.case[lc_only]  create=0 | QV=5 SV=5 CS=0 EN=5 NO=5 CL=5 DE=0 RC=5 WD=5 WO=5 | zero=5 max=0
    B.case[readable] create=0 | QV=0 SV=0 CS=0 EN=0 NO=0 CL=0 DE=0 RC=0 WD=0 WO=0 | zero=5 max=0
    B.link follow_open=0 sddl=O:MED:P(A;;KA;;;ME) has_link_value=False
    B.link openlink_open=0 sddl=O:MED:P(A;;KA;;;ME)(A;;KR;;;WD) link_value_type=6 len=210
    B.link enum_sees=Security
    B.link delete_open=0 ntdelete=0x0
    B.delete[wdc|opaque|lc_only|readable|base]=0     B.base_open_after=2
    ```
    (비트 이름: QV=KEY_QUERY_VALUE 0x1, SV=KEY_SET_VALUE 0x2, CS=KEY_CREATE_SUB_KEY 0x4, EN=0x8, NO=KEY_NOTIFY 0x10, CL=KEY_CREATE_LINK 0x20, DE=DELETE, RC=READ_CONTROL, WD=WRITE_DAC, WO=WRITE_OWNER. `wdc` SD = `O:ME D:P(A;;SD;;;OW)(A;;DC;;;ME)`, `opaque` = `O:ME D:P(A;;SD;;;OW)`, `lc_only` = `O:ME D:P(A;;SD;;;OW)(A;;LC;;;ME)`.)
  - 정리: HKCU 시험 키(링크 포함)는 3회차까지 모두 지워짐(`base_open_after=2`). 1회차는 Ⓑ 전에 멈춰 키를 만들지 않았다. HKLM·SCM에는 아무것도 바꾸지 않았다. 새 파일은 위 스크립트 하나와 이 문서. 실행 계정은 UAC로 걸러진 관리자 토큰(Medium). **지금 이 PC에 `sumun-collector`는 등록되어 있지 않다**(키 2, SCM 1060 — NET-5d 제거 뒤로 봄).

## 0. 확인한 사실

net3f·net5b의 사실은 "net3f K3"처럼 가리킨다.

| # | 사실 | 근거 |
|---|---|---|
| K1 | **실제 설치(NET-5d)의 세 키와 서비스 SD**: 서비스 키 `O:BAG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-…)`, `Security` `O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)`(보호 DACL, SY·BA만), `Parameters` `O:BAG:SYD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)(A;;CCDCSWRPRC;;;svc)`. 서비스 SD SACL `S:(AU;FA;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;WD)`. 서비스 토큰과 일반 사용자 모두 `Security`를 READ_CONTROL로 못 연다 → `probe_key(Security)` = `Unreadable(5)` → 늘 0x2000_0005. SD에 `(A;;DC;;;IU)`를 더하면 0x2000_0006(SCM SD 판정이 먼저), 되돌리면 0x2000_0005 | 작업자가 전한 관리자 실측 [확인됨 — 검토자는 다시 재지 않음]. "SCM이 SD를 정할 때 이 키를 만든다"는 [추측] |
| K2 | **이 PC에도 같은 일이 흔하다**: 서비스 키 791개 중 `Security`가 있는 것 187개, 그중 **33개는 일반 사용자가 READ_CONTROL·KEY_QUERY_VALUE·열거·접근 0·MAXIMUM_ALLOWED 어느 것으로도 못 연다(모두 5)**. 24개는 로그온 때 만들어지는 사용자별 서비스(`…_4c4d4a5`, 모두 2026-12-11), 나머지는 EventLog·SCardSvr·StiSvc·MDCoreSvc·CoworkVMService·jhi_service·VSInstallerElevationService 등. **그 33개 서비스의 SCM SD는 모두 일반 권한으로 읽힌다**(`scm_rc=ok`). 즉 "Security 키는 못 읽지만 SCM SD는 읽힘"은 Windows가 스스로 만드는 흔한 모양이다 | 실험 Ⓐ [확인됨]. 33개의 DACL이 K1과 같은 보호 SY·BA 꼴이라는 것은 [추측 — 일반 권한으로는 DACL을 못 읽음] |
| K3 | **읽히는 154개**: 133개가 Services 기본 상속 그대로(net3f K3와 같음), 그 밖은 LS·NS·NO·IU·SU·TrustedInstaller 읽기가 섞인 꼴. 자기 서비스 SID가 DACL에 든 것 1개. 보호 SY·BA만인 꼴은 읽히는 쪽에 0(당연 — 일반 사용자에게 읽기가 없으므로) | 실험 Ⓐ [확인됨] |
| K4 | **`Security` 값(서비스 SD 원본)과 SCM이 지금 돌려주는 SD**: 값을 읽을 수 있는 154개 중 SCM SD도 읽힌 146개에서 주인·DACL 글자가 **모두 같음**(다름 0). 즉 보통은 레지스트리 원본 = SCM 메모리 SD | 실험 Ⓐ [확인됨: 일반 권한으로 읽히는 키만]. "SCM은 부팅 때(services.exe 시작) 값을 읽어 메모리에 두고, `SetServiceObjectSecurity`는 메모리와 값 둘 다 쓴다, 값만 바꾸면 다음 부팅까지 반영 안 됨"은 [추측: MS 문서·net5b S15 — 이 실험은 둘이 같다는 것만 보였다] |
| K5 | **"쓰기는 되는데 읽기 제어는 안 되는 키"를 일반 권한으로 만들 수 있다**: DACL에 OWNER RIGHTS ACE(`(A;;SD;;;OW)`)가 있으면 주인의 숨은 RC·WRITE_DAC가 사라진다. `wdc`(`(A;;DC;;;ME)`)는 값 쓰기 0·READ_CONTROL 5, `lc_only`는 하위 키 만들기 0·READ_CONTROL 5, `opaque`는 DELETE만 0. **접근 0 열기는 어느 키에서나 5**(존재·권한 정보를 주지 않음). **MAXIMUM_ALLOWED 열기는 권한이 하나라도 있으면 0**(`opaque`도 DELETE 때문에 0), 하나도 없으면 5(HKLM 33개). 지우기는 DELETE만 있으면 됨 — **DELETE까지 빼면 시험 키를 지울 수 없다**(net3f 1회차 사고와 같은 꼴) → "읽기 제어도 쓰기도 아무것도 없는 깨끗한 못 읽음"은 HKCU로 만들면 남는다 | 실험 Ⓑ [확인됨] |
| K6 | **링크 키**: `Security`라는 이름의 링크 키는 부모 열거에서 그냥 하위 키 이름 `Security`로 보인다. 보통 열기(`RegOpenKeyExW` 옵션 0)는 **링크를 따라가 대상의 SD**를 보고(링크 값 없음), `REG_OPTION_OPEN_LINK`(8)로 열어야 링크 자신의 SD와 `SymbolicLinkValue`(REG_LINK, 형 6)가 보인다. 같은 하이브 안 링크는 일반 권한으로 만들고 지울 수 있다(지우기: OPEN_LINK + DELETE + `NtDeleteKey`) | 실험 Ⓑ [확인됨: HKCU]. HKLM `Services` 아래 링크를 만드는 데 필요한 권한(서비스 키 하위 키 만들기 = SY·BA)은 [추측] |
| K7 | **지금 코드**: `judge_keys`(`src/core/key_acl.rs:341`)는 서비스 키 → Security → Parameters 차례로 보고 **첫 오류를 돌려준다**. `Unreadable(_)`이면 **오류 번호와 상관없이** 0x2000_0005, Security `Missing`이면 통과. `probe_key`(`src/core/reg_store.rs:136`)는 READ_CONTROL로 **경로 다시 열기·링크 따라감**(옵션 0), 실패면 그 자리에서 `Unreadable` — **자기 시험(`see`의 비트별 열기)은 READ_CONTROL이 열렸을 때만 돈다**. 그래서 Security를 못 읽으면 서비스가 그 키에 쓰기를 가졌는지도 보지 않는다. 키 판정은 Security 키의 **DACL만** 보고, 그 안의 `Security` 값(다음 부팅 서비스 SD)은 누구도 판정하지 않는다. `check_with`는 흉내 중이면 0x2000_0005(`:79`). `SvcChecked::check`(`src/core/svc_acl.rs:170`)는 **SCM SD 판정을 먼저**, 그다음 키 판정. 시작 정리(`svc_win.rs:149` `load`)와 세션마다(`trace_record.rs:224` `start`)가 같은 `check`를 부른다. 등록 도우미는 새 설치·업데이트 모두에서 `set_sd`(`SetServiceObjectSecurity`, DACL만 — `svc_install.rs:229`)를 부른다 — 그래서 우리 설치에는 **늘 Security 키가 생긴다**[추측: K1·K2]. 도우미의 다시 읽기는 서비스 SD·Parameters SD만 비교하고 Security 키는 보지 않는다(`svc_install.rs:137`·`:138`) | [확인됨: 코드 읽기] |
| K8 | **서비스 토큰이 가진 그룹**(net3f K12의 [추측]): LS(S-1-5-19 — 사용자), 서비스 SID, SU(S-1-5-6), AU, BU [추측], WD, `S-1-5-80-0`(ALL SERVICES), LOCAL(S-1-2-0) 등. **IU(대화형)·사람 계정·다른 서비스 SID·TrustedInstaller는 없다** — 서비스 자기 시험은 이 주체들에게 준 권한을 볼 수 없다 | net3f K12·net3c C2 [추측 — NET-5h에서 `check_token`이 읽는 그룹 목록을 기록하면 확인 가능] |

## 1. 사례 표

심각도는 net3f·net5b와 같은 기준: 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우(또는 판정이 그런 상태를 통과시키는 경우), 높음은 다른 사용자·악성 프로그램·이웃 서비스가 기록을 읽거나 꾸미거나 수집을 멈추는 경우, 중간은 오표시·자원·남는 것·가용성, 낮음은 그 밖. **Security 키의 DACL을 바꾸려면 WRITE_DAC(지금 SY·BA)가 있어야 하므로 T1·T2·T5·T7의 "만드는 이"는 관리자·관리 도구·잘못된 설치기다** — 심각도는 net3f F7처럼 그 상태가 통과될 때의 피해로 매겼다.

"시험" 열: 순수 = 판정 함수에 `Probe` 값을 넣음, 가짜 = 가짜 OS(가짜 SCM·가짜 키 열기 결과·호출 기록), HKCU = HKCU 시험 키(일반 권한), 실제 일반 = 실제 HKLM을 일반 권한으로 읽기만, 관리자 = NET-5h(사용자가 실행 — PC 변경).

용어: "svc" = `S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887`. "실제 세 글자" = K1의 서비스 키·Security·Parameters SDDL. "실제 SCM SD" = `O:SYG:SY` + 계획 SD 정규형(net5b 용어 "계획 SD(주인 SY)"). "못 읽음 허용" = 작업자가 고를 수 있는 규칙(D-T1 (다)·(라)) — Security를 READ_CONTROL로 못 열 때 0x2000_0005 대신 통과시키는 것. "갈음 근거" = 못 읽음 허용에 붙이는 조건(D-T1 (다)의 ①~④). "Security 자기 시험" = 서비스 토큰으로 Security 경로를 쓰기 계열 비트 하나씩 열어 보는 일(열리면 바로 닫음). "쓰기 계열" = net3f 정의(0x2·0x4·0x20·DELETE·WRITE_DAC·WRITE_OWNER와 이를 포함하는 모든 표기). "고정 줄" = 붙은 앱이 받는 `start_failed_line(번호)`.

### 1-1. Security를 못 읽는 상태를 일부러 만들거나 악용하는 경우

| # | 심각도 | 사례 | 지금(현재 코드) | 기대(관찰할 수 있는 결과) | 시험 | 관련 |
|---|---|---|---|---|---|---|
| T1 | 치명 | **쓰기는 주고 읽기 제어는 뺌**: Security DACL에 서비스 토큰이 가진 주체에 쓰기 계열을 주되 READ_CONTROL은 주지 않음 — `(A;;DC;;;svc)`·`(A;;DC;;;LS)`·`(A;;LC;;;SU)`·`(A;;SD;;;BU)`·`(A;;WD;;;AU)`·`(A;;WO;;;WD)`·`(A;;0x20;;;S-1-5-80-0)`, 또는 OWNER RIGHTS로 주인의 숨은 RC를 없앤 꼴(K5 `wdc`). 서비스는 Security를 못 읽지만 **값(다음 부팅 서비스 SD)을 바꾸거나 키를 지우거나 DACL을 바꿀 수 있다** → 다음 부팅부터 SCM SD가 약해져 R2·F21의 SYSTEM 길. 못 읽음 허용을 갈음 근거 없이 넣으면(D-T1 (라)) 이 판이 통과한다 | 0x2000_0005(못 읽음 — 막히긴 함, 이유는 다름) | 각 판에서 **세션 시작 0·STOP 0·기록 쓰기 0**, 고정 줄 번호 ∈ {0x2000_0004, 0x2000_0005}(D-T5대로 — 추천이면 쓰기 비트가 실제로 열린 판은 0x2000_0004). Security 자기 시험으로 연 핸들로 부른 호출 = 닫기뿐(값 쓰기·키 지우기·SD 쓰기 0 — T10). 긍정 전제: 같은 판에서 쓰기 ACE만 뺀 판(못 읽음 + 쓰기 0)은 D-T1대로(추천 (다)면 통과 — T13) | 순수(가짜 결과 "RC 5 + SV 0") + HKCU(K5 `wdc`·`lc_only`·`opaque` 꼴을 `Security` 이름으로 — 시험 토큰의 SID는 ME지만 자기 시험은 SID와 상관없이 열림을 봄) | R2·F11·F12·F13·K5 |
| T2 | 치명 | **서비스 토큰에 없는 주체에 쓰기 + 읽기 제어 없음**: `(A;;DC;;;IU)`·`(A;;KA;;;S-1-5-21-…-1001)`·`(A;;KA;;;<다른 서비스 SID>)`·`(A;;WD;;;TrustedInstaller)`, 주인을 `O:IU`·`O:<사람 계정>`으로. 서비스에게는 아무 권한이 없으니 READ_CONTROL 5, Security 자기 시험도 모두 5 — **서비스는 이 판과 K1의 깨끗한 판을 구별할 수 없다**(K8). 대화형 사용자가 값을 약한 SD로 바꾸면 다음 부팅에 그 사용자가 `ChangeServiceConfig`로 SYSTEM | 0x2000_0005 | **D-T1대로**: (나)(설치 때 svc에 읽기를 줌)면 읽혀서 판정 → 0x2000_0004. (다)·(라)면 **통과(남는 위험)** — 이 경우 ⓐ 큰 단위 보고서 결정 항목에 "서비스가 볼 수 없는 주체의 Security 쓰기는 설치 때 확인(D-T2)과 다음 부팅 뒤 SCM SD 판정(T7)으로만 잡힘"을 적음(O61·O93) ⓑ D-T2 (가)면 설치 도우미의 다시 읽기가 이 판을 **설치 실패**로 잡음(가짜 SetupOs: Security SDDL에 위 ACE 하나 → 설치 결과 Err, 이번 설치가 만든 것 되돌림) ⓒ 다음 부팅 뒤 SCM SD가 약해지면 서비스 시작 정리에서 0x2000_0006(T7) | 순수·가짜 SetupOs | R2·F11·F13·K8 |
| T3 | 높음 | **못 읽음의 오류 번호를 섞음**: 못 읽음 허용을 넣을 때 5(거부)만이 "SCM이 만든 보호 키"의 모양이다. 1018(지우기 표시된 키 — 제거·다시 만들기 중), 6·87(핸들·인자), 1346(흉내 수준), 122 반복(크기), 1450(자원), 3, 그 밖을 같이 허용하면 **고장·경쟁 중인 키가 확인 없이 지나감**. 반대로 2(없음)를 5처럼 다루면 K7의 "없음 통과"가 바뀜 | 모든 Unreadable → 0x2000_0005 | D-T6대로. 추천 (가)면: Security `Unreadable(5)`만 못 읽음 허용 대상(갈음 근거 충족 시 통과), `Unreadable(1018)`·`(6)`·`(87)`·`(1346)`·`(122)`·`(1450)`·`(3)`·`(0xFFFF_FFFF)` → 0x2000_0005, `Missing` → D-T4대로(추천이면 통과 — 지금과 같음). 실제 OS가 내는 번호와 `Probe`에 담기는 번호가 같음(5가 다른 번호로 바뀌어 담기지 않음) | 순수 | F12·D-F8·K7 |
| T4 | 높음 | **못 읽음 허용이 다른 키로 번짐**: 허용을 `Kind::Security`가 아니라 "Unreadable이면" 또는 경로 글자(끝이 `Security`)로 걸면 서비스 키·Parameters를 못 읽는 판도 지나감 — Parameters의 svc RC를 빼거나(D-R4) 서비스 키를 보호 SY·BA로 바꾸면 **판정 전체가 꺼짐**. HKCU 시험 경로에 `Security`가 든 판(`…\Security\x\Parameters`)에서 키 종류를 잘못 고름 | 0x2000_0005 | 서비스 키 `Unreadable(5)` → 0x2000_0005, Parameters `Unreadable(5)` → 0x2000_0005(Security가 무엇이든). 서비스 키 `Missing` → 0x2000_0001, Parameters `Missing` → 0x2000_0001(지금 그대로). 시험 경로 `HKCU\…\Security\x\Parameters`(부모 이름이 `x`)에서 판정 대상 셋 = `…\Security\x`·`…\Security\x\Security`·`…\Security\x\Parameters`, 못 읽음 허용은 둘째에만 | 순수 + HKCU | F12·D-R4·K7 |
| T5 | 중간 | **Security가 링크 키**: 관리자 실수·도구가 Security를 다른 키를 가리키는 링크로 만들면 ⓐ 지금 `probe_key`는 **대상**의 SD를 판정(K6) — 대상이 읽히는 깨끗한 키면 통과 ⓑ 대상이 읽히지 않는 키면 5 → 못 읽음 허용이면 통과. SCM도 경로로 읽으므로 다음 부팅 SD는 **대상 키의 `Security` 값**[추측]. 링크 자신의 값(`SymbolicLinkValue`)을 쓸 수 있는 주체는 대상을 바꿔 다른 SD를 가리킬 수 있음. 못 읽는 키는 링크인지도 알 수 없다(값을 못 읽음) | 대상 SD 판정(링크인지 모름) | D-T7대로. 추천 (가)면: Security 자기 시험을 **따라가는 열기와 `REG_OPTION_OPEN_LINK` 열기 둘 다**로 하고 어느 쪽이든 쓰기 계열이 열리면 거부. 읽히는 Security가 링크면(OPEN_LINK로 읽은 SD·값으로 알 수 있을 때) 0x2000_0004. HKCU(○ — K6): `…\svc\Security`를 ⓐ 깨끗한 읽히는 키로 가는 링크(링크 자신에 `(A;;KA;;;ME)`) ⓑ `wdc` 꼴 키로 가는 링크 각각 → 세션 시작 0. 긍정 전제: 링크 아닌 깨끗한 판은 통과. 시험 뒤 링크 키 남김 0(OPEN_LINK + `NtDeleteKey`로 지움 — 보통 지우기는 대상을 지울 수 있음[추측]) | HKCU + 순수 | net3e R4·F17·K6 |
| T6 | 중간 | **Security 없음과 "있지만 거부"를 섞음**: 우리 설치는 늘 Security를 만든다(K7). 없음(2)은 지금 통과(F12). 갈음 근거를 "부모 열거에 이름이 없으면 없음"처럼 만들면 링크·대소문자·열거 경쟁에서 어긋날 수 있고, 반대로 거부(5)를 "없음"으로 바꾸면 F12의 "숨긴 키 통과"가 됨. 서비스 키에 남(SY·BA 밖)의 하위 키 만들기가 있고 Security가 없으면 남이 Security를 **자기 DACL로 만들어**(K5처럼 서비스가 못 읽게) 다음 부팅 SD를 정함 | 없음 → 통과 | 키 열기 결과 2 → `Missing`, 5 → `Unreadable(5)`(바뀌지 않음 — 열거 결과로 덮지 않음). D-T4대로(추천이면 `Missing` 통과). 서비스 키에 `(A;;LC;;;BU)`·`(A;;LC;;;S-1-5-80-0)`·`(A;CI;CC;;;IU)`가 있는 판 → 서비스 키 판정에서 0x2000_0004(Security 판정과 상관없이 — 회귀, F11) | 순수 + HKCU | F11·F12·K6·K7 |

### 1-2. SCM SD와 Security 원본, 판정 차례·시점

| # | 심각도 | 사례 | 지금(현재 코드) | 기대(관찰할 수 있는 결과) | 시험 | 관련 |
|---|---|---|---|---|---|---|
| T7 | 높음 | **Security 원본과 SCM이 지금 쓰는 SD가 다름**: 보통은 같다(K4 — 146/146). 그러나 값을 직접 바꾸면(regedit·`reg import`·도구 — SY·BA, 또는 T1·T2처럼 쓰기를 받은 주체) SCM은 다음 부팅까지 옛 SD를 쓴다[추측]. 그 사이 NET-5b SCM SD 판정은 "깨끗", 키 판정은 DACL만 보고 값 내용은 본 적이 없다(K7) — **지금도 다음 부팅 SD는 아무도 판정하지 않는다**. 못 읽음 허용(D-T1 (다))의 갈음 근거 ①은 "SCM SD 판정"인데, 그것이 보는 것은 **지금** SD이지 원본이 아니다 | 원본 판정 없음 | ⓐ 가짜 SCM이 약한 SD(`…(A;;DC;;;IU)`)를 돌려주면 Security probe가 무엇이든(`Missing`·`Unreadable(5)`·깨끗한 `Seen`) **0x2000_0006**(SCM 먼저 — 지금 그대로, 다음 부팅 뒤의 모습) ⓑ 가짜 SCM = 실제 SCM SD, Security 원본만 약함 → D-T3대로(추천 (가)면 통과 — 문서·보고서에 "원본은 다음 부팅 뒤 ⓐ로 잡힘"을 적음, (나)면 설치 때 도우미가 원본을 `judge_service_sddl`로 보고 틀리면 설치 실패) ⓒ 서비스 시작 정리·세션마다 둘 다 SCM에 다시 물음(이전 결과를 캐시해 허용 근거로 쓰지 않음 — T8) | 순수·가짜. 관리자 실측은 권하지 않음(값만 바꾸고 재부팅해야 하는 PC 변경 — 필요하면 NET-5h [탐색]) | F21·S15·K4·K7 |
| T8 | 중간 | **판정 차례·시점·경쟁**: 지금은 SCM SD → 키(서비스 키 → Security → Parameters), 첫 오류. 못 읽음 허용을 "SCM SD 판정 통과"에 기대게 하면 ⓐ 차례가 바뀌거나 ⓑ 다른 `check` 호출의 지난 결과를 쓰거나 ⓒ SCM SD 판정이 "확인 못 함"(0x2000_0007)인데 키 판정만 따로 불리는 길(`RegStore::check`를 `SvcChecked` 없이 쓰는 길)에서 갈음 근거 없이 허용됨. 둘 사이에 SD가 바뀌는 경쟁(SY·BA만 가능)은 다음 세션에서 다시 봄(D-F4) | SCM 먼저 | 가짜 SCM + 순수: SCM "틀림" + Security 5 → 0x2000_0006. SCM "확인 못 함" + Security 5 → 0x2000_0007. SCM 허용 + Security 5 + 갈음 근거 충족 → 통과(D-T1 (다)). SCM 허용 + Security 5 + Parameters 틀림 → 0x2000_0004(Security가 Parameters 오류를 가리지 않음 — 지금은 0x2000_0005가 먼저 나옴). 같은 입력 10번 같은 번호. **SCM SD 판정 없이 키 판정만 부르는 길**(`RegStore::check` 단독 — HKCU 시험 저장소 등)에서 Security 5는 D-T1 (다)의 ①을 채우지 못하므로 0x2000_0005(또는 그 길에서는 ①을 다른 방식으로 넘겨받음을 작업자가 정하고 시험) | 순수·가짜 | S14·F15·F16·K7 |
| T9 | 낮음 | **흉내 낸 스레드**: Security 자기 시험·MAXIMUM_ALLOWED 열기·OPEN_LINK 열기처럼 새 OS 호출을 더하면, 흉내 중에는 앱 사용자(IU)의 토큰으로 열려 **사용자에게 쓰기가 있는 판(T2의 `(A;;DC;;;IU)`)을 "서비스 쓰기"로**, 또는 식별 수준이라 1346으로 봄 | 흉내 중이면 판정 안 함(0x2000_0005) | 흉내 중 표시를 넣은 판: `SvcChecked` 길 → 0x2000_0007(SCM 먼저), `RegStore::check` 단독 → 0x2000_0005. 새 Security 열기 호출 수 0(가짜 열기 기록) | 가짜 | F18·S16 |
| T10 | 높음 | **Security 자기 시험이 쓰기 핸들을 씀**: 갈음 근거 ②(비트별 열기)에서 서비스에게 실제로 쓰기가 있으면(T1) 그 핸들은 **열린다**. 연 핸들로 값 쓰기·키 지우기·SD 쓰기를 하면 그 자체가 다음 부팅 SD 변경. 또 판정 실패 뒤 "고치려고" 수집기가 Security를 만들거나 SD를 바꾸면 R3(수집기가 만든 키의 주인 = LOCAL SERVICE)·R2가 됨 | Security 자기 시험 없음 | 가짜 열기 기록: Security 경로로 연 핸들마다 부른 호출 = 닫기뿐(`RegSetValueExW`·`RegDeleteKey*`·`RegSetKeySecurity`·`SetSecurityInfo`·`RegCreateKeyExW` 0). 릴리스 수집기 글자: `RegSetKeySecurity`·`RegDeleteKeyW`·`RegDeleteKeyExW`·`RegCreateKeyExW`·`NtDeleteKey`·`SetSecurityInfo`의 SE_REGISTRY_KEY 길 0(지금 `SetSecurityInfo`는 프로세스·스레드 DACL에 쓰므로 글자 검사는 레지스트리 함수만). 긍정 전제: `RegOpenKeyExW`·`RegGetKeySecurity` 글자 ≥1, T1 판에서 열린 핸들 수 ≥1(시험이 실제로 쓰기 비트를 열어 봤음) | 가짜 + 릴리스 글자 | F13·R2·R3 |
| T11 | 중간 | **갈음 근거로 쓸 수 없는 열기 결과**: 접근 0 열기는 어느 키에서나 5(K5) — "열기 0이 성공하면 있음"은 늘 거짓. MAXIMUM_ALLOWED 열기는 권한이 하나라도 있으면 성공(K5 `opaque` — DELETE만으로도) — "MAX가 열리면 위험"은 KEY_QUERY_VALUE만 받은 무해한 판(`(A;;CC;;;svc)` — 원본 SD 읽기)도 거부하고, "MAX가 5면 깨끗"은 서비스 토큰에 대해서만 맞다(T2는 못 봄). REG_OPTION_OPEN_LINK를 빠뜨린 MAX 열기는 링크 대상만 봄 | 없음 | 판정이 접근 0 열기 결과를 근거로 쓰지 않음(가짜가 접근 0 열기에 "성공"을 주어도 판정 같음). MAX 열기를 쓴다면 MAX 성공 → 비트별 확인으로 넘어감(MAX 성공만으로 거부·허용 0): 가짜 "RC 5 + QV 0 + 쓰기 비트 모두 5 + MAX 0" → D-T1 (다)의 ②를 채움(통과 — 읽기 계열만), "RC 5 + DELETE 0 + MAX 0" → 거부 | 순수·가짜 | K5·S13 |
| T12 | 중간 | **설치 때 Security 권한을 바꾸는 선택(D-T1 (나))의 함정**: ⓐ SCM이 `SetServiceObjectSecurity`(업데이트마다 `set_sd` — K7)·관리자의 `sc sdset` 때 Security 키를 다시 만들거나 DACL을 보호 SY·BA로 되돌리면[추측 — 모름] 업데이트·손 설정 뒤 수집기가 다시 0x2000_0005(가용성 — 안전 쪽으로 깨짐) ⓑ 도우미가 차례를 틀려 `set_sd` **앞에** DACL을 바꾸면 SCM이 덮음 ⓒ svc에 RC가 아니라 `KW`·`KA`(RC 포함 별칭 — net3f K5)를 주면 R2 ⓓ 다시 읽기에 Security가 없으면 틀린 DACL로 설치 성공 ⓔ 도우미에 "시스템이 관리하는 키의 DACL 쓰기"라는 새 쓰기가 생김(새 권한 부여 — §3 새 공격면) | 해당 없음 | (나)를 고를 때만: 가짜 SetupOs 기록 — `set_sd` 뒤에 Security SD 쓰기, 준 글자가 `judge_sddl(Kind::Security, …)` 허용이고 svc 권한 ⊆ 읽기 계열(0x20019), 다시 읽기가 Security SDDL을 비교(틀리면 설치 실패·이번 설치가 만든 것 되돌림). 관리자(NET-5h): 새 설치·같은 판 업데이트·`sc sdset`(계획 SD 그대로 다시 걸기) 뒤 각각 Security SDDL 기록 [탐색 — ⓐ의 답] | 가짜 SetupOs + 관리자 | I12·R2·K7 |

### 1-3. 회귀·긍정 전제·시험·표시

| # | 심각도 | 사례 | 지금(현재 코드) | 기대(관찰할 수 있는 결과) | 시험 | 관련 |
|---|---|---|---|---|---|---|
| T13 | 높음 | **실제 설치 회귀(긍정 전제)**: 지금 실제 설치에서 수집기가 기록을 **전혀** 시작하지 못한다(K-D1). 고친 뒤 실제 세 글자와 실제 SCM SD에서 통과해야 한다. 순수 시험이 실제 글자가 아닌 "비슷한 글자"로만 통과하면 실제에서 또 깨질 수 있음 | 0x2000_0005 | 순수: `judge_sddl(Service, <K1 서비스 키 글자 원문>)` 허용, `judge_sddl(Parameters, <K1 Parameters 글자 원문>)` 허용, `judge_sddl(Security, "O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)")` 허용(관리자가 읽었을 때의 모양), `judge_service_sddl(<실제 SCM SD>)` 허용. 판정 전체: 서비스 키 `Seen{K1 글자, granted 0x20019}` + Security `Unreadable(5)`(D-T1 (다)면 Security 자기 시험 "쓰기 비트 모두 5") + Parameters `Seen{K1 글자, granted 0x2001B}` + SCM `Seen{실제 SCM SD, LC·RC}` → **통과**(세션 시작 1번, 0x2000_0004~7 0번). D-T1 (나)면 Security `Seen{(나)가 거는 글자, granted ⊆ 0x20019}` → 통과. 관리자(NET-5h): 다시 설치 뒤 앱 연결 → ETW 세션 1개·연결 줄이 앱에, 고정 줄 0 | 순수 + 관리자 | K1·I12·E841 계열 |
| T14 | 중간 | **서비스 키·Parameters·읽히는 Security 판정은 그대로(회귀)**: Security 몫을 고치다가 `judge_keys`의 다른 갈래나 `judge_sddl(Kind::Security, …)`(읽힐 때의 판정)를 느슨하게 만들면 net3f F1~F11이 깨짐 | net3f 규칙 | 순수: 서비스 키 `(A;CI;KA;;;svc)` 판 → 0x2000_0004, Parameters `(A;;KA;;;LS)` 판 → 0x2000_0004, Parameters에 상속 전용 CO → 0x2000_0004, 서비스 키 `Unreadable(5)` → 0x2000_0005, 서비스 키·Parameters `Missing` → 0x2000_0001. **읽히는** Security `O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;;KA;;;svc)` → 0x2000_0004, `…(A;;KR;;;BU)` → 통과(R21), 주인 `O:LS` → 0x2000_0004, NULL DACL → 0x2000_0004, 읽히는데 granted에 0x2 → 0x2000_0004. SCM SD 판정 사례(net5b S1~S11)는 손대지 않음 | 순수 | F1~F11·R21·S1~S11 |
| T15 | 낮음 | **번호가 섞임**: Security 못 읽음 + 쓰기 비트가 실제로 열림(T1)을 0x2000_0005("확인 못 함")로 보내면 사용자는 "권한을 못 읽었다"로 오해하고 실제 위험(서비스가 원본 SD를 쓸 수 있음)을 모름. 새 번호를 만들면 0x2000_0001~7과 겹치지 않아야 함 | 해당 없음 | D-T5대로(추천 (가)면 0x2000_0004). 새 번호를 만들면 고객 비트 0x2000_0000이 있고 0x2000_0001~7과 다름, 고정 줄은 지금 `start_failed_line` 꼴(SDDL·SID 글자 0). 긍정 전제: 실제 설치 판(T13)에서 0x2000_0004~7 0번 | 순수 | F20·S20 |
| T16 | 중간 | **판정을 끄는 시험 길이 릴리스에 남음**: "Security 판정 건너뛰기"·"못 읽음 허용 켜기"·"SCM 판정 없이 허용" 같은 스위치를 인자·환경 변수·ServiceMain 인자·파일·빌드 기능으로 두면 릴리스에서 켜질 수 있음. 허용 조건을 저장소 생성 인자(`RegStore::at(…, allow_unreadable_security)`)처럼 바깥에서 고를 수 있게 하면 시험용 값이 제품 길로 샘 | 해당 없음 | 허용 규칙은 키 종류(`Kind::Security`)와 오류 번호·갈음 근거로만 정해지고, 고르는 인자·환경 변수 0. 릴리스 수집기 글자에 작업자가 정한 시험 스위치 글자 0, 환경 변수 `SUMUN_*`·ServiceMain 인자를 준 판도 판정 결과 같음(net3f F19·net5b S19 방식). 디버그 `--etw`(메모리 저장소)는 키·SCM 판정 호출 0, 시작 1번(긍정 전제) | 릴리스 글자 + 가짜 | F19·S19 |
| T17 | 중간 | **모든 길에서 같은 Security 규칙**: 서비스 시작 정리(`load` → STOP)와 세션마다(`Record::start`)가 같은 `check`를 부르지만(K7), 고치면서 한쪽에만 허용을 넣거나 시작 정리 때 얻은 허용을 세션에 그대로 쓰면, 시작 때 깨끗했다가 나중에 T1 꼴이 된 판을 놓침 | 같은 `check` | 가짜 SCM + 가짜 저장소 + 가짜 제어기: T1 판일 때 ⓐ 시작 정리 ⓑ 정리가 기록을 못 넘긴 판의 첫 앱 연결 ⓒ 둘째·셋째 연결 — 모든 길에서 STOP 0·쓰기 0·StartTrace 0, 고정 줄 2초 안. T13 판이면 기록된 이름 STOP 1번·시작 1번. 첫 연결 T13 판(시작 1번) → 끊기 → T1 판으로 바꿈 → 다음 연결 StartTrace 0(세션마다 다시 — D-F4) | 가짜 | F15·F16·S14·S15 |
| T18 | 낮음 | **호출 수·핸들·감사**: Security 자기 시험이 비트마다(따라감·OPEN_LINK 둘이면 두 배) 열기를 하면 세션마다 수십 번. 오류 길에서 닫지 않으면 핸들이 쌓임. 개체 접근 감사가 켜진 PC면 실패 열기가 보안 로그에 남을 수 있음(레지스트리 SACL은 보통 없음 [추측]) | 해당 없음 | 가짜: 세션 한 번의 Security 열기 시도 ≤ 작업자가 정한 상한, 연 핸들 수 = 닫은 핸들 수(단계마다 실패를 넣은 판 포함), 앱 붙기·떨어지기 200번에도 판정 한 번 100ms 안. 관리자(NET-5h — 판정 아님, [탐색]): 감사가 켜진 PC면 앱 연결 10번에 보안 로그 4656 증가 수 | 가짜 + 관리자 | S18·S24 |
| T19 | 중간 | **시험이 거짓으로 통과**: 일반 권한 `npm test`에는 실제 `sumun-collector` 키가 없다(지금 2·1060). 다른 서비스의 Security(K2 — 33개)는 일반 사용자에게도 모두 5라 "못 읽음 + 쓰기 0"이 늘 나와, 판정이 고장 나도 "깨끗". 반대로 HKCU에서는 "아무 권한도 없는 못 읽음"을 만들면 지울 수 없어 남는다(K5 — DELETE를 남기면 그 DELETE가 쓰기 계열이라 거부가 맞음) | 해당 없음 | 긍정 전제(못 읽음 + 쓰기 0 → 통과)는 **순수·가짜**로(가짜 결과를 바꿔 넣는 자리). HKCU는 부정 사례(`wdc`·`lc_only`·`opaque`·링크 — 모두 세션 시작 0)에만 쓰고, 시험 뒤 `HKCU\Software`에 시험 앞머리 키 0(DELETE를 OW ACE로 남김 — K5). 변이 확인: ⓐ "Security 못 읽음이면 늘 통과"로 바꾼 판에서 T1 HKCU `wdc` 사례와 T3 1018 사례가 실패 ⓑ "Security 자기 시험이 늘 깨끗"으로 바꾼 판에서 T1 순수 사례가 실패 ⓒ "SCM 판정 결과를 보지 않음"으로 바꾼 판에서 T8 "SCM 확인 못 함 + Security 5" 사례가 실패. 실제 HKLM 다른 서비스 Security를 시험 기대에 쓰는 assertion 0(PC마다 다름) — 쓰려면 `[NET-5f] 실측` 스크립트로만 | 순수·가짜·HKCU | F14·S21·K2·K5 |

사례 수: 치명 2(T1·T2) / 높음 5(T3·T4·T7·T10·T13) / 중간 9(T5·T6·T8·T11·T12·T14·T16·T17·T19) / 낮음 3(T9·T15·T18). 합 19.

- 이전 사례와의 관계
  - net3f **F12** → T3·T4·T6(오류 번호·키 종류·없음과 거부). **F12의 기대 "Security 보안 설명자 읽기 5 → 판정 실패(D-F8)"를 바꾸는 것이 D-T1 (다)·(라)** — O93대로 원래 기대와 이유(실제 설치에서 SCM이 서비스가 못 읽는 Security를 만들고, Windows 자체 서비스 33개도 같은 꼴 — K1·K2)를 남길 것.
  - net3e **R2**·net3f **F11** → T1·T2·T6(서비스가 Security를 못 씀은 자기 시험으로, 남이 못 씀은 D-T1에 따라). R2 "실제" 칸의 "`Services\sumun-collector\Security`도 5"는 T1·T13의 관리자 칸으로 이어 씀.
  - net3f **F13**(해석과 자기 시험 둘 다) → D-T1 (다)는 Security에서 해석을 못 하므로 자기 시험 + SCM SD 판정 + 설치 때 확인으로 갈음 — F13의 "둘 다"를 Security에서만 좁히는 셈(O61: 좁힌 assertion은 재검토 또는 결정 항목).
  - net3f **F17**(TOCTOU)·net3e **R4**(링크) → T5. **F18** → T9. **F20** → T15. **F15·F16** → T17. **F19** → T16. **F14** → T19.
  - net5b **S12·S14** → T8, **S15**("레지스트리 Security 값 대신 SCM 질의") → T7(그 반대쪽 — 원본은 아무도 판정하지 않음), **S13** → T10·T11.
  - 새 사례: T1(쓰기만 주고 RC를 뺀 Security — HKCU로 재현됨), T2(서비스가 볼 수 없는 주체 — 남는 위험), T7(다음 부팅 SD 판정 공백), T11(접근 0·MAX 열기의 뜻), T12(설치기가 시스템 관리 키를 바꾸는 선택의 함정), T13(실제 세 글자 긍정 전제).

## 2. 결정이 필요한 것

| # | 질문 | 선택지와 각 위험 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-T1 | **Security 키를 어떻게 다루나**(K-D1, T1·T2·T13) | (가) **판정에서 뺌**(Security는 보지 않음) — 위험: T1(서비스 자신이 원본 SD를 쓸 수 있는 판)까지 못 봄. R2의 핵심("수집기 프로세스가 Security를 못 씀")이 사라짐 / (나) **설치 때 권한을 바꿈**: 도우미가 `set_sd` 뒤 Security DACL에 svc 읽기(RC 또는 KR)를 더하고 다시 읽기로 확인 — 수집기 판정은 지금 그대로 — 위험: SCM이 관리하는 키를 바꿈, SCM이 업데이트·`sc sdset` 때 되돌리는지 모름(T12 ⓐ — 되돌리면 다시 못 씀), 도우미에 새 쓰기, NET-5h 전에는 동작 여부를 모름 / (다) **못 읽음(정확히 5)을 조건부로 허용**: ① 같은 `check` 안에서 SCM SD 판정(NET-5b)이 먼저 통과 ② Security 자기 시험 — 쓰기 계열 비트 하나씩(따라감·OPEN_LINK 둘 다 — D-T7) 모두 5 ③ 서비스 키 판정 통과(남의 하위 키 만들기 0 — T6) ④ 오류 번호 5만(D-T6) — 위험: T2(서비스 토큰에 없는 주체의 쓰기)는 못 봄 → D-T2·T7로 메움 / (라) 못 읽음(5)이면 그냥 통과 — 위험: T1이 통과(치명) / (마) 다른 근거로 완전히 갈음: 부모 열거로 Security의 마지막 쓰기 시각을 기록해 바뀌면 거부 — 위험: 정상 `sc sdset`·업데이트도 시각을 바꿈, 시각은 증거가 아님 | **(다)** + D-T2 (가) | Security 키는 서비스 SD의 "저장본"입니다. 웹으로 치면 설정 파일 원본인데, Windows(SCM)가 그 파일을 관리자만 열 수 있게 잠가 둡니다 — 이 PC의 Windows 서비스 33개도 똑같이 잠겨 있습니다(K2). 그래서 수집기가 그 파일의 **권한표**를 읽겠다는 지금 규칙이 실제로는 지켜질 수 없었습니다. (다)는 "권한표는 못 읽어도, **나(서비스)는 그 파일을 고칠 수 없다**는 것을 직접 열어 보고 확인하고(②), 지금 Windows가 실제로 쓰는 설정(SCM SD)이 안전한지도 확인(①)"하는 방식입니다. 이것으로 R2가 걱정한 "수집기가 뚫리면 원본을 바꿔 SYSTEM"은 막힙니다. 남는 빈틈은 "서비스가 아닌 다른 사용자에게 쓰기를 준 경우"(T2)인데, 그 권한표를 만들려면 이미 관리자여야 하고, 설치 때 관리자 권한인 도우미가 한 번 확인(D-T2)하고, 다음 부팅 뒤에는 SCM SD 판정이 잡습니다(T7). (나)가 판정은 가장 완전하지만 Windows가 관리하는 키를 바꾸고, Windows가 그 변경을 되돌리는지 모르는 채로 들어가야 합니다 — 되돌리면 같은 결함이 업데이트 뒤에 다시 납니다. **(다)를 고르면 net3f F12·F13의 기대를 좁히는 것이므로 O61·O93대로 보고서 결정 항목에 올립니다.** 새 권한·새 쓰기가 없어 새 공격면도 아닙니다(§3) |
| D-T2 | **설치 도우미가 Security를 확인하나**(T2·T12) | (가) 다시 읽기(`read_back`)에 Security 키 주인·DACL(관리자라 읽힘)을 더해 `key_acl::judge_sddl(Kind::Security, …)`로 판정 — 틀리면 설치 실패·이번 설치가 만든 것 되돌림 — 위험: 도우미 코드(NET-5c 몫)에 새 읽기, SCM이 Security를 만들지 않는 경우(없음)를 어떻게 볼지 정해야 함 / (나) 확인 안 함 — 위험: T2가 영영 안 보임(다음 부팅 뒤 SCM SD가 약해질 때만) / (다) 정확한 글자 비교(`O:SYG:SYD:P(A;CI;KA;;;SY)(A;CI;KA;;;BA)`) — 위험: Windows 판마다 SCM이 만드는 꼴이 다르면 설치 실패 | (가) | 설치 순간에는 도우미가 관리자라 권한표를 읽을 수 있습니다. 수집기가 볼 수 없는 빈틈(T2)을 그때 한 번 메우는 셈이고, 수집기와 **같은 판정 함수**를 쓰므로 기준이 갈리지 않습니다(net5 I12의 "교차" 생각). 글자 그대로 비교(다)는 Windows 판이 바뀌면 깨지기 쉽습니다. 도우미 코드를 바꾸므로 NET-5c 사례의 재배정(O28)으로 보고서에 적기를 권합니다. 없음(2)은 D-T4와 같게 통과로 두는 편이 일관됩니다 |
| D-T3 | **Security 값(다음 부팅 서비스 SD 원본)을 판정하나**(T7) | (가) 판정 안 함 — 원본이 약하면 다음 부팅 뒤 SCM SD 판정이 0x2000_0006으로 잡음, 그 사이는 공백 / (나) 설치 도우미가 다시 읽기에서 원본도 `judge_service_sddl`로 봄 / (다) 수집기가 원본을 읽어 판정 — Security 읽기 권한이 필요(D-T1 (나) 전제) | (가) | 보통 원본과 SCM SD는 같습니다(K4 — 146개 모두). 원본만 따로 바꾸려면 Security 쓰기가 있어야 하고, 그 쓰기는 D-T1 (다)②(서비스)와 D-T2(설치 때 남)가 이미 봅니다. 도우미는 방금 `set_sd`로 원본을 쓴 직후라 (나)는 얻는 것이 작습니다. 다만 "원본은 아무도 판정하지 않는다"를 보고서와 map.md 주의 사항에 적기를 권합니다 |
| D-T4 | **Security가 없을 때(2)**(T6) | (가) 지금처럼 통과 / (나) 우리 설치는 늘 만드니 "확인 못 함"(0x2000_0005) | (가) | 없으면 SCM은 지금 메모리 SD를 쓰고(그것은 ①이 확인), 다음 부팅에는 기본 SD를 쓸 텐데[추측] 그 기본 SD는 IU·SU에 사용자 정의 제어를 줘서(net5b K3) SCM SD 판정이 0x2000_0006으로 잡습니다 — 안전 쪽으로 깨집니다. 지우려면 SY·BA여야 합니다. (나)는 F12 긍정 전제("Security 없음 통과")를 바꾸는 일이라 테스트 수정·보고서 항목이 늘어나는데 얻는 것이 작습니다 |
| D-T5 | **못 읽음 + 자기 시험에서 쓰기 비트가 열림**의 번호(T1·T15) | (가) 0x2000_0004("권한 틀림" — 쓸 수 있음이 확인됨) / (나) 0x2000_0005("확인 못 함") / (다) 새 번호 | (가) | 서비스가 원본을 쓸 수 있다는 것은 "모르겠다"가 아니라 "틀렸다"가 확인된 상태입니다. 고치는 방법(Security 권한 되돌리기)도 Parameters·서비스 키 틀림과 같은 쪽입니다. 새 번호는 앱 문구·시험이 늘어나는데 사용자에게 주는 정보가 (가)와 거의 같습니다 |
| D-T6 | **허용할 오류 번호**(T3) | (가) 5(ERROR_ACCESS_DENIED)만 / (나) 5와 1346 / (다) 모든 Unreadable | (가) | SCM이 만든 잠긴 키의 모양은 5뿐입니다(K1·K2 — 33개 모두 5). 1018(지우는 중)·122(크기) 등은 고장·경쟁 신호라 지금처럼 "확인 못 함"이 맞습니다. 1346(흉내)은 판정 전에 이미 걸러집니다(T9) |
| D-T7 | **링크 키**(T5) | (가) Security 자기 시험을 따라감·`REG_OPTION_OPEN_LINK` 둘 다로 하고 어느 쪽이든 쓰기 계열이 열리면 거부, 읽히는데 링크면 거부 / (나) 지금처럼 따라감만 / (다) 링크면 늘 거부 — 못 읽는 키는 링크인지 알 수 없어 실제로 할 수 없음 | (가) | SCM은 경로로 읽으므로 대상 키가 중요하고(따라감), 링크 자신의 대상 값을 바꿀 수 있는 주체도 중요합니다(OPEN_LINK). 둘 다 열어 보는 비용은 열기 몇 번입니다. 링크를 만들려면 서비스 키 하위 키 만들기(SY·BA)가 필요해 실제로 일어날 일은 드뭅니다 [추측]. Parameters·서비스 키도 지금 링크를 따라가는데(K7), 그쪽은 NET-5f 범위 밖 관찰로 progress.md에 적기를 권합니다 |
| D-T8 | **시험 방법**(T13·T19) | (가) 판정·흐름은 순수·가짜로, 부정 사례는 HKCU(링크 포함), 실제는 NET-5h / (나) (가) + 실제 HKLM 다른 서비스의 Security(일반 권한에 5)를 `npm test` 기대에 씀 / (다) 관리자 실측만 | (가) | 다른 서비스의 Security는 PC마다 있고 없음이 달라(K2 — 사용자별 서비스 이름에 붙는 꼬리도 PC마다 다름) 시험이 흔들립니다. 실제 OS 길은 `[NET-5f] 실측` 스크립트(이 검토의 스크립트를 커밋하거나 줄여서)로 한 번 남기고, 실제 설치 회귀(T13)는 NET-5h가 봅니다 |

## 3. 배정 요약

- **NET-5f**: T1·T3·T4·T5·T6·T7(순수·가짜 몫)·T8·T9·T10·T11·T13(순수 몫)·T14·T15·T16·T17·T19 전부, T2(순수 몫과 D-T1에 따른 기대), T12(D-T1 (나)를 고를 때만 — 가짜 SetupOs 몫), T18(가짜 몫).
  - D-T2 (가)를 고르면 T2의 "설치 실패" 기대는 등록 도우미(`svc_install`·`svc_setup_win` — NET-5c가 만든 파일)를 바꾸는 일이다. NET-5f에 함께 두거나 새 작은 단위로 나눌 수 있다 — 어느 쪽이든 **NET-5c 사례 재배정이므로 NET 보고서 결정 항목에 올리기를 권한다**(O28).
- **NET-5h(관리자 다시 실측 — PC 변경 ⑤, 사용자가 실행)**: T13 실제(다시 설치 → 앱 연결 → ETW 세션 1개, 고정 줄 0 — NET-5d E841 계열 다시), T1·R2 실제 몫 중 **읽기만 하는 것**(서비스로 뜬 수집기가 실제 Security를 비트별로 열어 모두 5 — 결과는 세션이 열리는지로 간접 관찰), T12 실제(D-T1 (나)일 때 — 설치·업데이트·`sc sdset` 뒤 Security SDDL [탐색]. (다)여도 설치·업데이트 뒤 Security SDDL을 관리자로 한 번 기록해 K1이 업데이트 뒤에도 같은지 보기를 권함 [탐색]), T18 감사 기록([탐색]), K8 서비스 토큰 그룹 목록(수집기 `check_token`이 읽는 값을 실측 로그로 — 할 수 있으면).
  - **권하지 않는 관리자 실측**: Security DACL을 일부러 약하게 바꾸기(T1·T2 실제), Security 값만 바꾸고 재부팅(T7 실제). 실제 시스템 키를 위험한 상태로 두는 PC 변경이고 되돌리기 실패 때 피해가 크다. 순수·가짜·HKCU로 충분히 판정할 수 있다.
- **사례 재배정·기대 변경(O28·O61·O93 — NET 보고서 결정 항목에 올리기를 권함)**
  - net3f **F12**의 "Security 읽기 5 → 판정 실패" → D-T1 (다)면 "5 + 갈음 근거 충족 → 통과"로 바뀜(원래 기대·이유는 §1 끝 "이전 사례와의 관계"). 이 기대를 시험하는 기존 테스트가 있다면 바꾸는 데 사용자의 "테스트 수정 허용"이 필요할 것이다(검토자는 `test/`를 읽지 않아 어느 파일인지 모른다).
  - net3f **F13**의 "해석과 자기 시험 둘 다"가 Security에서는 "자기 시험 + SCM SD 판정 + 설치 때 확인"으로 좁아짐(O61 — 좁힌 assertion은 이 검토자에게 다시 보이거나 결정 항목에).
  - T2의 남는 위험(서비스가 볼 수 없는 주체의 Security 쓰기) — D-T2·T7로 메운다는 판단을 결정 항목에.
  - D-T2 (가)의 도우미 변경 — NET-5c 몫 재배정.
- **새 공격면 판단(O59·O92 참고용)**
  - D-T1 **(다)** + D-T2 (가)라면 **새 공격면 아님**으로 본다: 새 바깥 연결 0(로컬 레지스트리·SCM 호출만), 새 사용자 확인 창 0, 새 바깥 출력 0(고정 줄 번호는 기존 0x2000_0004·5), **새 권한 부여 0**. 새 입력은 "서비스 토큰으로 Security를 비트별로 연 결과"(열기 성공/실패 — OS가 줌)와, 도우미 쪽 "관리자가 읽은 Security SDDL"(SY·BA만 바꿀 수 있는 값)이다. 다만 수집기 실행 파일이 **쓰기 비트로 HKLM 키 열기를 처음 시도**하므로(지금 `see`는 READ_CONTROL이 열린 핸들에서만 비트를 열어 봄) T10의 "연 핸들은 닫기만"·릴리스 글자 검사가 이 노드의 경계 검사다. 이 판단은 O92대로 큰 단위 보고서 결정 항목에도 올릴 것.
  - D-T1 **(나)**라면 **새 공격면으로 본다**: 도우미가 시스템 관리 키에 **새 권한(svc 읽기)을 부여**한다. 그 경우 T12를 중심으로 이 문서 사례를 다시 받거나(검토자 재검토) 보고서 결정 항목에 올려야 한다.
  - D-T1 (가)·(라)는 공격면을 늘리지 않지만 R2·F11의 보호를 줄인다(위 D-T1 위험 칸).

### 일반 권한으로 자동 판정할 수 있는 것

- 순수: T1(가짜 결과)·T2·T3·T4·T6·T7·T8·T11·T13(실제 글자)·T14·T15.
- 가짜(가짜 SCM·가짜 열기 기록·가짜 저장소·가짜 제어기·가짜 SetupOs): T7·T8·T9·T10·T11·T12·T16·T17·T18·T19.
- HKCU(일반 권한, 시험 뒤 키 0 — K5·K6): T1(`wdc`·`lc_only`·`opaque`를 `Security` 이름으로), T4(경로 이름), T5(링크 두 가지), T6(서비스 키 하위 키 만들기는 HKCU 부모 키 DACL로).
- 릴리스 글자: T10·T16.
- "없음"을 보는 검사의 긍정 전제: T1 쓰기 ACE를 뺀 판은 D-T1대로 통과, T3 `Missing` 통과, T4 Security만 허용, T5 링크 아닌 깨끗한 판 통과, T6 Security `Missing` 통과, T7 ⓐ에서 SCM 약함은 늘 0x2000_0006, T8 SCM 허용 + 갈음 근거 충족이면 통과, T10 `RegOpenKeyExW`·`RegGetKeySecurity` 글자 ≥1·T1 판에서 열린 핸들 ≥1, T11 읽기 계열만 열리면 ② 충족, T13 실제 세 글자·실제 SCM SD 통과, T14 `(A;;KR;;;BU)`가 든 읽히는 Security 통과, T15 실제 판에서 새 번호 0, T16 디버그 시작 1번, T17 T13 판에서 STOP·시작 1번, T19 변이 셋이 각각 실패.

## 4. 한계

- 관리자·LOCAL SERVICE·실제 `sumun-collector` 서비스로는 실험하지 않았다(지금 등록되어 있지 않음). 다음은 [추측]이며 관리자 실측(NET-5h)이 필요하다.
  - SCM이 Security 키를 **언제** 만들고 DACL을 언제 정하는지 — `SetServiceObjectSecurity` 첫 호출 때 보호 SY·BA로 만들고, 이미 있으면 값만 쓰는지, 업데이트·`sc sdset` 때 DACL을 되돌리는지(T12 ⓐ, D-T1 (나)의 성패).
  - K2의 33개 잠긴 Security 키가 K1과 같은 DACL인지(일반 권한으로 못 읽음).
  - 서비스 토큰의 그룹 목록(K8)과, 서비스 토큰으로 실제 Security를 비트별로 열 때 모두 5인지(K1의 READ_CONTROL 5만 확인됨), MAXIMUM_ALLOWED 열기도 5인지.
  - SCM이 Security 값을 읽는 때(부팅 때만인지)와, 값만 바꾼 뒤 `QueryServiceObjectSecurity`가 옛 SD를 돌려주는지(K4는 "보통 같다"만 보였다).
  - Security가 없을 때 다음 부팅의 SCM 기본 SD 모양(D-T4의 근거 — net5b K3의 흔한 꼴일 것).
  - HKLM `Services` 아래에서 링크 키를 만들 수 있는 주체와, SCM이 링크를 따라 값을 읽는지(T5).
- 일반 사용자 토큰과 서비스 토큰은 다르다: K2의 "모두 5"는 일반 사용자 기준이다. 서비스 토큰에는 SU·`S-1-5-80-0`·자기 서비스 SID가 더 있다.
- HKCU 실험(K5·K6)은 내가 주인인 키에서 OWNER RIGHTS ACE로 주인 권한을 지운 것이다. HKLM의 SY 주인 키와 접근 검사 흐름은 같다고 보지만 확인하지 않았다.
- `own_sid_in_dacl=1`의 서비스 이름은 출력하지 않았다(판정에 쓰지 않음).
- 이 PC는 도메인에 들지 않았다. 도메인 그룹 정책의 "시스템 서비스" 보안 설정이 서비스 SD나 Security 키를 바꾸는지는 보지 않았다.
- 실험 스크립트는 커밋하지 않았다. 실측 근거로 인용하려면 작업자가 `[NET-5f] 실측` 커밋으로 남겨야 한다(O55). 스크립트는 실행 사이에 고쳤다(머리 "방법 결함·고침") — 고치기 전 판은 남아 있지 않다(O76: 고친 내용은 머리에 적음).

## 5. 작업자 결정(자율 승인 — 사용자 사후 검토, 2026-12-12)

- D-T1 (다)·D-T3 (가)·D-T4 (가)·D-T5 (가)·D-T6 (가)·D-T7 (가)·D-T8 (가) — 검토자 추천 그대로. NET-5f에서 구현.
- D-T2 (가) — 추천 그대로이나 **새 노드 NET-5i**로 나눔(등록 도우미 = NET-5c 파일 변경, O28 재배정 — NET 보고서 결정 항목).
- T8의 "SCM SD 판정 없이 키 판정만 부르는 길"은 지금 `judge_keys`(Security `Unreadable(5)` → 0x2000_0005) 그대로 둠. SCM SD 판정 뒤 길만 새 판정을 씀.
- 새 공격면 아님(O92) — 검토자 §3 판단을 따름, NET 보고서 결정 항목.
