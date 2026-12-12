# [NET-5b] 보안 사례 — SCM 서비스 보안 설명자 스스로 확인(D-F6 (다), net3f F21)

- 출처: 2026-12-12, 별도 컨텍스트 보안 검토 에이전트(O10·O59). NET-5b는 새 입력(SCM이 준 자기 서비스 개체의 보안 설명자, 서비스 토큰으로 서비스 핸들을 열어 본 결과)과 새 거부 경로(틀리면 세션을 열지 않거나 서비스를 멈춤)를 만들므로 사례를 새로 받았다.
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net3f-cases.md`(전체), `docs/ai/net5-cases.md`(I7·I8·I12·I13·I19·I33·D-I2·P1·P10·P14와 §3), `docs/ai/net3c-cases.md`(C6·D-C2·D-C9 줄), `src/core/key_acl.rs`, `src/core/reg_store.rs`, `src/core/trace_record.rs`, `src/core/svc_win.rs`, `src/core/svc_plan.rs`, `src/core/svc_setup_win.rs`(서비스 SD 걸기·다시 읽기 부분), `src/core/svc_install.rs`(SD 비교 줄만 grep), `src/core/service.rs`, `src/core/etw.rs`(원천 start·stop), `src/core/route.rs`(`start_failed_line`만), `src/collector_main.rs`.
  - 읽지 않은 것: progress.md, docs/for-me/ 전체, method-feedback.md, 커밋 본문, `test/` 폴더.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적고, 추천은 결정 표(§2)에만 둔다.
- 이 문서는 net3f **F21**을 그대로 쓰고(S1), net5 **I8·I33**의 NET-5b 몫을 구체화하며, 판정을 속이는 표현·검사 시점·못 읽음·자기 시험·시험 방법 쪽 사례를 더한다.
- 실험 스크립트(일반 권한, **읽기만**. 서비스 만들기·바꾸기·지우기·시작·멈춤 없음, 레지스트리 쓰기 없음, 바깥 연결 없음, 관리자 요청 없음. `OpenServiceW`로 연 핸들은 열렸는지만 세고 바로 닫음 — 어떤 SCM 호출에도 쓰지 않음. **커밋하지 않았다** — 근거로 인용하려면 작업자가 `[NET-5b] 실측` 커밋으로 남겨야 한다, O55):
  - `scripts/probe/net5b-review/net5b-probe.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net5b-review\net5b-probe.ps1`
    - ① 모든 서비스(284개)의 SD를 `QueryServiceObjectSecurity(OWNER|GROUP|DACL)`로 읽어 주인·그룹·제어 비트·ACE 종류·플래그를 **이진 ACL을 돌며**(GetAce) 셈. 서비스 일반 권한 매핑 뒤 SY·BA 밖 주체에 F21 비트(DC·SD·WD·WO)·I8 비트(+RP·WP·DT·CR)가 있는 서비스 셈. 레이블(`LABEL_SECURITY_INFORMATION`)·SACL 읽기 시도 ② 서비스마다 권한 비트 하나씩 `OpenServiceW` 시도(열리면 바로 닫음)와, 같은 SD에 대한 `AccessCheck`(내 토큰·서비스 매핑) 예측이 맞는지 ③ SDDL 글자 OS 왕복(정규형) ④ 같은 글자를 서비스 매핑·키 매핑으로 `AccessCheck` ⑥ `CreatePrivateObjectSecurity`로 만든이 SD를 서비스 매핑·키 매핑으로 "붙인" 꼴(일반 권한이 무엇으로 바뀌나).
  - 실행 5번. **방법 결함·고침(O76)**: 1회차는 파일이 BOM 없는 UTF-8이라 PowerShell 5.1이 한글 때문에 구문을 잘못 읽어 실행 안 됨 → BOM 붙임. 2회차는 `$null`이 빈 글자로 넘어가 `OpenSCManagerW`가 123(이름 틀림) → `[NullString]::Value`로, `whoami`가 Git의 것으로 잡혀 → `System32\whoami.exe`로, `0x80000000` 형 변환 실패 → 고침. 3회차는 `AccessCheck`에 일반 권한(GR)을 매핑하지 않고 넘겨 282건이 1360(ERROR_GENERIC_NOT_MAPPED)으로 "불일치" → `MapGenericMask` 뒤 넘기도록 고침(4회차부터 불일치 0). 4회차의 ⑥은 주인을 `SY`로 준 만든이 SD라 1307(주인으로 줄 수 없음) → 주인 칸을 빼고 5회차. 아래 출력은 3회차(①·②의 셈 — 4·5회차와 같은 값)와 4·5회차(②의 일치, ⑥, 조건 ACE 원문) 줄이다.
  - 출력 요지(원문 줄, 긴 SID는 줄임, 이 PC 사용자 SID는 `ME`):
    ```
    0.integrity = Mandatory Label\Medium Mandatory Level
    1.scm_connect = ok
    1.total = 284  read_fail = open=5x5
    1.owners = SYx268 BAx6 S-1-5-80-9560…x5          1.groups = SYx268 BAx6 S-1-5-80-9560…x5
    1.owner_not_SY = AppXSvc=S-1-5-80-9560… BITS=BA CertPropSvc=BA embeddedmode=S-1-5-80-9560… EntAppSvc=S-1-5-80-9560… msiserver=S-1-5-80-9560… SCardSvr=BA ScDeviceEnum=BA SCPolicySvc=BA StateRepository=S-1-5-80-9560… TrustedInstaller=BA
    1.control(0x1C00 부분) = 0x1000x1 0x0x278        1.protected = wuappupsvc
    1.ace_types = 9x6 0x1268                          1.ace_flags = 2x21 3x4 0x1249
    1.generic_bits_in_stored = 0
    1.f21_hit(SY·BA 밖에 DC·SD·WD·WO, 일반 권한은 서비스 매핑 뒤) = 17   1.i8_hit(+RP·WP·DT·CR) = 269
    1.example = AppXSvc S-1-5-80-9560… 0xF01FF   1.example = CoworkVMService S-1-5-80-1949… 0xF01FF   1.example = DoSvc S-1-5-80-3055… 0x20022   1.example = MDCoreSvc S-1-5-80-1913… 0xF01FF
    1.dacl_top = x148 D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)
    1.dacl_top = x5 D:(…SY…)(…BA…)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)(A;;CR;;;AU)
    1.dacl_top = x4 D:(A;;CCLCLORC;;;AU)(A;;CCDCLCSWRPWPDTLORCWDWO;;;SY)(A;;CCLCSWRPWPDTLORCWDWO;;;BA)(A;;CCLCRPLO;;;BU)
    1.conditional_ace = lfsvc …(A;;LCRP;;;S-1-15-3-1024-2158…)(A;;LCRP;;;IU)(A;;LCRP;;;S-1-5-32-2158456844-…)(XA;;LCRPWP;;;S-1-15-3-1024-3842…;(!(WIN://ISMULTISESSIONSKU)))(XA;;LCRPWP;;;IU;(!(WIN://ISMULTISESSIONSKU)))(XA;;LCRPWP;;;S-1-5-32-3842824567-…;(…))
                       || SEMgrSvc …(A;;LC;;;AC)(A;;LC;;;IU)(A;;LC;;;AU)(XA;;RPWP;;;S-1-15-3-1024-2169…;(!(WIN://ISMULTISESSIONSKU)))(XA;;RPWP;;;IU;(…))(XA;;RPWP;;;S-1-5-32-2169237947-…;(…))
    1.label_query = x230 S: || x48 (빈 글자) || x5 open=5 || x1 S:AI
    1.sacl_query = q0=5x30
    2.open_by_bit = CC=okx283 DC=5x284 LC=okx284 SW=okx270 RP=okx86 WP=okx16 DT=okx16 LO=okx280 CR=okx249 SD=5x284 RC=okx279 WD=5x284 WO=5x284 GA=5x284 GW=5x284 GR=okx267 GX=okx15 MAX=okx284 ASS=1314x279 x200=5x284
    2.me_openable_dangerous = WPx16 RPx86 DTx16 CRx249
    2.accesscheck_vs_open = agree 4743 disagree 0
    2.open_name['sumun-collector'] RC = 1060   ['SUMUN-COLLECTOR'] = 1060   ['sumun-collector '] = 1060   ['a\b'] = 123   [''] = 123   ['EVENTLOG'] = ok   null_scm = 6
    3.rt[plan] = D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;S-1-5-80-4165…)
    3.rt[plan_O_SY] = O:SYG:SYD:(…plan과 같음…)
    3.rt[hex_all 0xF01FF] = (A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)   3.rt[0x2] = (A;;DC;;;IU)   3.rt[0X2] = (A;;DC;;;IU)   3.rt[0x20002] = (A;;DCRC;;;IU)
    3.rt[GA|GW|GX|GR|KR|KA|FW|FX|FA] = 글자 그대로   3.rt[s-1-5-80-4165… 소문자] = S-1-5-80-4165…   3.rt[S-1-5-4] = IU   3.rt[S-1-5-6] = SU
    3.rt[0x200] = (A;;0x200;;;IU)   3.rt[0x100000] = (A;;0x100000;;;IU)   3.rt[null_dacl] = O:SYD:NO_ACCESS_CONTROL   3.rt[empty] = O:SYD:   3.rt[noD] = O:SY
    3.rt[cond] = (XA;;DC;;;WD;(Exists WIN://SYSAPPID))   3.rt[obj] = (OA;;DC;00000000-…-000000000001;;IU)   3.rt[io] = (A;CIIO;DC;;;IU)(A;;LCRC;;;IU)
    4.ac[FW_WD] svc_MAX=0x120116 svc_DC=0x2        4.ac[owner_me_empty] svc_MAX=0x60000 svc_WD=0x40000     4.ac[owner_me_ow_rc] svc_MAX=0x20000 svc_WD=denied
    4.ac[null_dacl] svc_MAX=0xF01FF svc_DC=0x2 svc_WD=0x40000   4.ac[cond_true] svc_DC=0x2   4.ac[cond_false] denied   4.ac[obj_guid] denied   4.ac[io_only] denied
    4.ac[iu] svc_DC=0x2   4.ac[au] svc_DC=0x2   4.ac[plan_as_me] svc_MAX=0x20004 svc_DC=denied svc_WD=denied
    4.ac[GX_WD] svc_MAX=0x20000000 (ACE 안의 일반 권한은 AccessCheck가 매핑하지 않음 — 날 비트끼리만 맞음)
    6.mapped[GA] svc=D:(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;IU) key=D:(A;;KA;;;IU)
    6.mapped[GW] svc=D:(A;;DCRC;;;IU) key=D:(A;;KW;;;IU)
    6.mapped[GX] svc=D:(A;;RPWPDTCRRC;;;IU) key=D:(A;;KR;;;IU)
    6.mapped[GR] svc=D:(A;;CCLCSWLORC;;;IU) key=D:(A;;KR;;;IU)
    6.mapped[KR] svc=D:(A;;KR;;;IU)   6.mapped[KX] svc=D:(A;;KR;;;IU)
    6.mapped[FW] svc=D:(A;;DCLCRPCRRC;;;IU) key=D:(A;;DCLCRPRC;;;IU)   6.mapped[FX] svc=D:(A;;WPLORC;;;IU)   6.mapped[FR] svc=D:(A;;CCSWLORC;;;IU)   6.mapped[FA] svc=전체
    6.mapped[io_GA] svc=D:(A;CIIO;GA;;;IU)
    5.left = 바꾼 것 없음(만든 파일은 이 스크립트뿐)
    ```
  - 정리: 바꾼 것 없음. 새 파일은 위 스크립트 하나와 이 문서. 실행 계정은 UAC로 걸러진 관리자 토큰(Medium). `CreatePrivateObjectSecurity`가 만든 SD는 메모리에서 바로 지웠다(`DestroyPrivateObjectSecurity`).

## 0. 확인한 사실

net3f-cases의 사실은 "net3f K13"처럼 가리킨다.

| # | 사실 | 근거 |
|---|---|---|
| K1 | **서비스 SD의 주인**: 읽힌 279개 중 주인 SY 268·BA 6(BITS·CertPropSvc·SCardSvr·ScDeviceEnum·SCPolicySvc·TrustedInstaller)·TrustedInstaller SID 5(AppXSvc·embeddedmode·EntAppSvc·msiserver·StateRepository). 그룹은 주인과 같은 셈. 사람 계정·LS·서비스 자신 SID가 주인인 서비스 0. 5개는 일반 사용자가 READ_CONTROL로도 못 연다(5) | 실험 ① [확인됨]. "SCM이 `CreateService` 때 주인을 SY로 둔다"는 [추측] — 268개가 근거 |
| K2 | **서비스 DACL의 모양**: ACE 종류는 허용 1268·**조건 허용(콜백, 종류 9) 6** — lfsvc·SEMgrSvc가 `(XA;;LCRPWP;;;IU;(!(WIN://ISMULTISESSIONSKU)))`처럼 조건부로 시작·멈춤을 준다. 거부·객체 ACE 0. 상속 플래그가 붙은 ACE CI 21·OICI 4(서비스 개체는 자식이 없는데도 있음). DACL 보호(`P`) 1개(wuappupsvc)뿐, 나머지 278개는 `D:` 그대로(AI·P 없음). 저장된 마스크에 일반 권한(G*) 비트 0. `S-1-15-3-…`(능력 SID)·`S-1-5-32-<큰 수…>`(능력 그룹 SID)도 실제로 나온다 | 실험 ① [확인됨] |
| K3 | **가장 흔한 꼴(148개) = Windows 기본처럼 보이는 꼴**: `D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)` — IU·SU에 사용자 정의 제어(CR) 포함, 시작·멈춤(RP·WP)은 없음 | 실험 ① [확인됨]. "`CreateService` 기본값이 이 꼴"은 [추측](net5 P1과 같은 결론) |
| K4 | **SY·BA 밖에 위험 권한을 준 서비스**(이진 ACL을 돌고 서비스 매핑 뒤 셈 — net3f K13의 글자 셈보다 정확): F21 비트(DC·SD·WD·WO) 17개(예: AppXSvc가 TrustedInstaller에 전체, DoSvc가 어떤 서비스 SID에 0x20022 = DC·WP·RC, MDCoreSvc·CoworkVMService가 서비스 SID에 전체). I8 비트(+RP·WP·DT·CR)까지 넣으면 269개 — **거의 모든 Windows 서비스가 SY·BA 밖에 CR이나 RP를 준다** | 실험 ① [확인됨] |
| K5 | **레이블·SACL**: 레이블 질의는 `S:`(빈 SACL) 230·빈 글자 48·`S:AI` 1 — 무결성 레이블 ACE 0. SACL 질의는 5(ACCESS_SYSTEM_SECURITY 없음), `OpenServiceW(ACCESS_SYSTEM_SECURITY)`는 1314(특권 없음) 279개. 즉 **SACL(감사)은 특권 없이는 못 읽는다** | 실험 ① ② [확인됨] |
| K6 | **일반 사용자(Medium)가 서비스를 비트마다 열기**: DC·SD·WD·WO·GA·GW는 284개 모두 5. 열리는 것: CC 283·LC 284·SW 270·LO 280·RC 279·GR 267·**RP 86·CR 249·WP 16·DT 16·GX 15**. 뜻 없는 비트 0x200은 모두 5(잘못된 인자가 아니라 거부). **`MAXIMUM_ALLOWED`는 284개 모두 열린다** — 그런데 SC 핸들은 커널 핸들이 아니라 받은 권한을 물어볼 방법이 없다 [추측: `NtQueryObject` 대상 아님] | 실험 ② [확인됨] |
| K7 | **SCM의 판단 = 표준 `AccessCheck` + 서비스 매핑**: 읽은 SD를 내 토큰·서비스 일반 매핑(`GENERIC_READ`=0x2008D, `GENERIC_WRITE`=0x20002, `GENERIC_EXECUTE`=0x20170, `GENERIC_ALL`=0xF01FF)으로 `AccessCheck`한 결과와 실제 `OpenServiceW` 결과가 4,743건 모두 같음(불일치 0). 즉 SD 해석을 OS 접근 검사와 맞출 수 있는 근거 | 실험 ② [확인됨: 내 토큰·주인 아닌 경우]. 주인의 숨은 권한까지 SCM이 같은지는 [추측] — 아래 K10 |
| K8 | **서비스 권한표 ≠ 키 권한표**: 같은 비트가 서비스에서는 뜻이 다르다 — 0x1 CC(설정 조회)·0x2 DC(**설정 바꾸기**)·0x4 LC(상태 조회)·0x8 SW(의존 목록)·0x10 RP(**시작**)·0x20 WP(**멈춤**)·0x40 DT(일시 정지)·0x80 LO(상태 묻기)·0x100 CR(사용자 정의 제어). OS 글자 변환기는 개체 종류를 모르므로 **키·파일 별칭으로 적는다**: `KR`(0x20019) = 서비스에선 CC·SW·RP·RC(시작 포함), `KW`(0x20006) = DC·LC·RC(설정 바꾸기 포함), `KA`(0xF003F) = DC·RP·WP·SD·WD·WO 포함, `FW`(0x120116) = DC·LC·RP·CR·RC + SYNCHRONIZE, `FX`(0x1200A0) = WP·LO·RC + SYNCHRONIZE(멈춤 포함), `FR`(0x120089) = CC·SW·LO·RC + SYNCHRONIZE. `0xF01FF` → `CCDCLCSWRPWPDTLOCRSDRCWDWO`, `0x20002` → `DCRC` | 실험 ③ ⑥ [확인됨]. 비트 뜻은 [추측: MS 문서 — 실험 ②에서 비트별 열기와 AccessCheck가 맞은 것이 간접 근거] |
| K9 | **일반 권한(G*)의 매핑이 개체마다 다르다**: 서비스에 붙이면 `GA` → 전체, `GW` → `DCRC`(**설정 바꾸기**), `GX` → `RPWPDTCRRC`(**시작·멈춤·정지·사용자 제어**), `GR` → `CCLCSWLORC`. 키에 붙이면 `GW` → `KW`, `GX` → `KR`, `GR` → `KR`. 상속 전용 ACE의 G*는 그대로 남는다(`(A;CIIO;GA;;;IU)`). `AccessCheck`는 ACE 안의 G*를 매핑하지 않는다(날 G* 비트끼리만 맞음) | 실험 ⑥ ④ [확인됨]. SCM이 `SetServiceObjectSecurity` 때 ACE의 G*를 서비스 매핑으로 바꿔 저장한다는 것은 [추측] — K2의 "저장된 G* 0"이 간접 근거 |
| K10 | **주인·OW·NULL·조건·객체·상속 전용**(AccessCheck, 서비스 매핑): 빈 DACL이어도 주인은 RC·WD(0x60000), `(A;;RC;;;OW)`가 있으면 주인도 RC만. NULL DACL은 누구나 0xF01FF. 조건 참 `(XA;;DC;;;WD;(Member_of {SID(WD)}))` → DC 받음, 거짓 → 0. GUID 있는 객체 ACE → 0. 상속 전용 → 0. `(A;;DC;;;IU)`·`(A;;DC;;;AU)` → 내 토큰이 DC 받음. 계획 SD(`O:SYG:SY` + `service_sddl()`)는 내(IU) 토큰에 0x20004(LC·RC)만 | 실험 ④ [확인됨: AccessCheck]. 실제 SCM이 주인 숨은 권한을 주는지는 [추측](주인이 나인 서비스를 만들 수 없어 실측 못 함) |
| K11 | **SDDL 글자 왕복**: 계획 SD 글자는 그대로 돌아오고, `O:SY`를 붙이면 `O:SYG:SY…`. 16진·대문자 `0X`는 낱글자로, 소문자 SID·`S-1-5-4`·`S-1-5-6`은 `IU`·`SU`·대문자 정규형으로. 뜻 없는 비트(0x200·SYNCHRONIZE 0x100000)는 16진 그대로. G*·K*·F*는 글자 그대로. NULL DACL·빈 DACL(`O:SYD:`)·DACL 없음(`O:SY`)은 서로 다르게 남음. 조건·객체·상속 전용 ACE는 그대로 | 실험 ③ [확인됨] |
| K12 | **서비스 이름**: `OpenServiceW`는 이름 대소문자를 가리지 않는다(`EVENTLOG` 열림). `sumun-collector`는 지금 없음(1060), 끝 공백 1060, `a\b`·빈 이름 123, SCM 핸들 없음 6 | 실험 ② [확인됨] |
| K13 | **지금 코드**: `svc_plan::service_sddl()`은 **주인 칸 없이 DACL만**(`src/core/svc_plan.rs:87`~`:89`). 등록 도우미는 `SetServiceObjectSecurity(DACL_SECURITY_INFORMATION)`로 DACL만 걸고(`src/core/svc_setup_win.rs:571`~`:578`), 다시 읽기도 DACL만 비교한다(`:696`~`:704`, `svc_install.rs:137`) — **서비스 SD의 주인은 아무도 정하지도 확인하지도 않는다**. `key_acl`의 권한표는 키 뜻(`LC`=0x4를 하위 키 만들기로, `READ`=0x20019, G*를 키 매핑으로 — `src/core/key_acl.rs:36`·`:54`~`:113`)이고 주인 칸이 없으면 거부한다(`:256`). 세션마다 `Record::start` → `store.check()`(`src/core/trace_record.rs:223`~`:224`), 서비스 시작 정리는 `load()` → `check()`(`:177`~`:178`, `svc_win.rs:144`~`:150`). `RegStore::check_with`는 흉내 중이면 `CODE_KEY_UNVERIFIED`(`reg_store.rs:79`~`:80`). 시작 못함 번호는 0x2000_0001~5(`trace_record.rs:17`~`:23`). ServiceMain 인자는 서비스 이름과 대소문자 무시로 같아야(`service.rs:70`~`:75`), 토큰은 서비스 SID가 켜져 있어야 한다(`:78`~`:92`) | [확인됨: 코드 읽기] |

## 1. 사례 표

심각도는 net3f-cases와 같은 기준: 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우, 높음은 다른 사용자·악성 프로그램·이웃 서비스가 기록을 읽거나 꾸미거나 수집을 멈추는 경우(또는 판정이 그런 SD를 통과시키는 경우), 중간은 오표시·자원·남는 것, 낮음은 그 밖.

"자동" 열: ○ = 일반 권한 자동 시험으로 판정, △ = 일부만, ✕ = 관리자·실제 서비스 등록이 필요(사용자 실측 — NET-5d).

용어: "svc" = 서비스 SID `S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887`. "계획 SD" = `svc_plan::service_sddl()` 글자. "계획 SD(주인 SY)" = `"O:SY" + service_sddl()`, 그 OS 정규형 = `O:SYG:SYD:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;svc)`(K11). "SD 판정" = 서비스 SD 글자(주인·DACL)를 받아 허용/거부를 답하는 일(어떻게 만들지는 작업자가 정함). "자기 시험" = 서비스 자신의 토큰으로 자기 서비스를 권한 비트마다 `OpenServiceW`해 열리는지 보는 일. "남" = SY·BA 밖의 모든 주체(svc·LS·SU·IU·AU·BU·WD·NS·`S-1-5-80-0`·다른 서비스 SID·TrustedInstaller·`LA`·사람 계정·AC·능력 SID·능력 그룹 SID·RC·WR 등 — 금지 목록이 아니라 허용 목록 밖 전부). "F21 비트" = DC 0x2·SD(DELETE) 0x10000·WD 0x40000·WO 0x80000과 이를 포함하는 모든 표기(GA·GW·KA·KW·FA·FW·16진). "I8 비트" = F21 비트 + RP 0x10·WP 0x20·DT 0x40·CR 0x100(과 이를 포함하는 GX·KR·KX·FX). "읽기 계열(서비스)" = CC 0x1·LC 0x4·SW 0x8·LO 0x80·RC 0x20000(= 서비스 `GR` 매핑 0x2008D). "가짜 SCM" = 자동 시험에서 SD 글자·열기 결과·오류 번호를 돌려주는 시험 자리. "고정 줄" = 붙은 앱이 받는 `start_failed_line(번호)`.

### 1-1. 판정을 속이는 표현(SD 판정 함수 — 일반 권한 ○)

| # | 심각도 | 사례 | 지금(현재 코드) | 기대(판정 함수에 넣을 SDDL과 허용/거부, 긍정 전제 포함) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|---|
| S1 | 치명 | **F21 그대로 + 남의 범위**: 서비스 SD가 남에게 SERVICE_CHANGE_CONFIG(DC)·WRITE_DAC·WRITE_OWNER·DELETE·전체를 주면 그 주체(수집기 자신·LS 이웃·일반 사용자)가 `ChangeServiceConfig`로 실행 파일·계정을 바꿔 SYSTEM으로 감 — 레지스트리를 쓰지 않으므로 NET-3f 키 판정이 못 봄. 이 PC에도 17개 서비스가 그렇다(K4). 금지 목록(LS·IU·AU…)만 보면 SU·ALL SERVICES·다른 서비스 SID·TrustedInstaller·능력 그룹 SID(K2)를 놓침 | SD 판정 없음. 설치 뒤 확인은 도우미의 DACL 다시 읽기(K13)뿐 | 판정(○): 계획 SD(주인 SY)의 끝에 ACE 하나씩 더한 판 → **거부**: `(A;;DC;;;IU)`·`(A;;SD;;;AU)`·`(A;;WD;;;SU)`·`(A;;WO;;;LS)`·`(A;;DC;;;svc)`·`(A;;DC;;;S-1-5-80-0)`·`(A;;DC;;;NS)`·`(A;;DC;;;BU)`·`(A;;DC;;;WD)`·`(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464)`(TrustedInstaller — AppXSvc 꼴, K4)·`(A;;DCWPRC;;;S-1-5-80-3055155277-3816794035-3994065555-2874236192-2635212245)`(다른 서비스 SID — DoSvc 꼴)·`(A;;DC;;;LA)`·`(A;;DC;;;S-1-5-21-1-2-3-1001)`·`(A;;DC;;;AC)`·`(A;;DC;;;S-1-15-3-1024-1)`·`(A;;DC;;;S-1-5-32-2158456844-3754929254-744589270-3611187126-2481208986-30837703-3416168463-2437063433)`(능력 그룹 SID — K2)·`(A;;DC;;;RC)`·`(A;;DC;;;WR)`. **긍정 전제**: 계획 SD(주인 SY) → 허용, 그 OS 정규형 → 허용, 주인 BA 판(`O:BA` + 계획 SD) → 허용. 남에게 읽기 계열만 준 판(`(A;;CCLCSWLORC;;;AU)`·`(A;;LC;;;S-1-15-3-1024-1)`) → 허용 | ○ | F21·I8·K2·K4·net3f K12 | NET-5b |
| S2 | 높음 | **키 권한표를 서비스에 그대로 씀**(K8): ⓐ `key_acl`처럼 LC(0x4)를 "쓰기"로 보면 계획 SD의 `(A;;LCRC;;;IU)`가 늘 거부(늘 시작 못 함). ⓑ 남에게 키 `READ`(0x20019)를 허용하면 그 안의 **RP(시작)**가 통과. ⓒ OS 정규형은 서비스 마스크도 키·파일 별칭으로 적는다 — DC·LC·RC를 준 ACE는 `KW`로, DC·LC·RP·CR·RC + SYNCHRONIZE는 `FW`로 나옴. 별칭을 "키 쓰기니까 서비스와 상관없음"으로 무시하거나 모르는 글자로 건너뛰면 설정 바꾸기를 놓침 | `key_acl` 권한표는 키 뜻(K13) | 판정(○): IU에 각각 `KW`·`KA`·`FW`·`FA`·`0x20006`·`0x120116`·`0xF003F` → **거부**(DC 포함). `(A;;LCRC;;;IU)`·`(A;;LCRC;;;svc)` → **허용**(긍정 전제 — 키 표로 보면 LC가 하위 키 만들기라 거부되는 판). `KR`·`KX`(0x20019 = CC·SW·RP·RC)·`FX`(WP 포함) → D-S1대로((가)면 허용, (나)면 거부). `FR`(SYNCHRONIZE 포함) → D-S6대로. 같은 SD의 표기만 다른 판은 판정이 같음: `0x20006`↔`KW`↔`DCLCRC`, `0xF01FF`↔`CCDCLCSWRPWPDTLOCRSDRCWDWO`, `0x2`↔`0X2`↔`DC` | ○ | K8·K11·F2 | NET-5b |
| S3 | 높음 | **일반 권한(G*)을 키 매핑으로 풂**(K9): 서비스에서 `GW` = DC·RC, `GX` = 시작·멈춤·정지·사용자 제어. 키 매핑으로 풀면 `GX`가 "읽기"(KR)가 되어 멈춤(WP)을 놓치고, `GR`은 RP 포함으로 잘못 거부됨. SCM은 저장할 때 G*를 바꾼다고 보지만(K9 [추측]) 판정 함수는 시험 입력·상속 전용 ACE로 G*를 받을 수 있음 | `key_acl::parse_rights`는 키 매핑(K13) | 판정(○): `(A;;GA;;;IU)`·`(A;;GW;;;IU)`·`(A;;GW;;;svc)`·`(A;;0x40000000;;;IU)`·`(A;;0x10000000;;;IU)` → **거부**. `(A;;GX;;;IU)`·`(A;;0x20000000;;;IU)` → D-S1 (나)면 거부, (가)면 허용. `(A;;GR;;;IU)`·`(A;;0x80000000;;;IU)` → **허용**(긍정 전제 — 서비스 GR은 읽기 계열만). 상속 전용 G*(`(A;CIIO;GA;;;IU)`)는 D-S6대로 | ○ | K9·F2 | NET-5b |
| S4 | 중간 | **SID·권한 글자 표기**: 소문자 SID(`s-1-5-80-4165…`)·16진 하위 권한(`S-1-5-0x4`)·앞 0(`S-1-5-04`)·소문자 별칭(`iu`)이 같은 SID(K11·net3f K5). 같은 두 글자가 권한 자리와 SID 자리에서 뜻이 다름(`WD` = WRITE_DAC / Everyone, `RC` = READ_CONTROL / RESTRICTED). `0x00000002`처럼 앞 0이 붙은 16진 | 없음 | 판정(○): `(A;;DC;;;S-1-5-4)`·`(A;;DC;;;s-1-5-4)`·`(A;;DC;;;S-1-5-0x4)`·`(A;;DC;;;iu)` → 모두 `(A;;DC;;;IU)`와 같이 거부. `(A;;WD;;;IU)` 거부, `(A;;DC;;;RC)` 거부, `(A;;RC;;;WD)` 허용(긍정 전제 — Everyone에 SD 읽기만), `(A;;LCRC;;;s-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887)` → 정규형 계획 SD와 같은 판정(허용 — 긍정 전제). `(A;;0x00000002;;;IU)` 거부 | ○ | K11·F3 | NET-5b |
| S5 | 높음 | **ACE 종류**: 실제 Windows 서비스에 조건 ACE가 있다(K2 — lfsvc·SEMgrSvc의 `(XA;;LCRPWP;;;IU;(!(WIN://ISMULTISESSIONSKU)))`). 조건은 참이면 권한을 준다(K10). 판정이 모르는 종류를 건너뛰거나 조건을 "거짓일 것"으로 보면 조건부 설정 바꾸기를 놓침. 객체 ACE·콜백 ACE·감사 종류가 DACL에 섞인 판 | 없음 | 판정(○): `(XA;;DC;;;IU;(!(WIN://ISMULTISESSIONSKU)))`·`(XA;;GA;;;WD;(Exists WIN://SYSAPPID))`·`(OA;;DC;00000000-0000-0000-0000-000000000001;;IU)`·`(ZA;;DC;;;IU;(Exists x))` → **거부**(조건·형식과 상관없이 F21 비트를 남에게 줌). `(XA;;LC;;;IU;(!(WIN://ISMULTISESSIONSKU)))` → **허용**(긍정 전제 — 읽기 계열만). 판정이 해석하지 못하는 ACE 종류·망가진 ACL → 거부(통과 0) | ○ | K2·K10·F4 | NET-5b |
| S6 | 높음 | **거부 ACE에 기댐**: 허용 뒤 거부는 무시되고, 거부 먼저여도 `(D;;DC;;;IU)`는 WD·WO·SD를 남긴다(키의 net3f K7과 같은 꼴). 거부가 SU·ALL SERVICES처럼 어떤 프로세스엔 없는 그룹을 겨누면 비켜 감 | 없음 | 판정(○): `(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;IU)(D;;DC;;;IU)` → 거부, `(D;;DC;;;IU)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;IU)` → 거부, `(D;;GA;;;S-1-5-80-0)(A;;DC;;;LS)` → 거부. 긍정 전제: 계획 SD(주인 SY) + 남 밖을 겨눈 거부 `(D;;GA;;;AN)` → 허용 | ○ | F5·D-F3 | NET-5b |
| S7 | 높음 | **주인**: 주인은 DACL과 상관없이 RC·WRITE_DAC를 받는다(K10 — 빈 DACL에서 0x60000). 주인이 svc·LS·사람 계정이면 DACL을 다시 써 DC를 얻음. **계획 SD 글자에는 주인 칸이 없고**, 도우미는 DACL만 걸고 DACL만 다시 읽는다(K13) — 판정 입력을 DACL만 질의해 받으면(`O:` 없음) 주인을 못 봄. 반대로 주인을 요구하는 판정에 `service_sddl()`을 그대로 넣으면 늘 거부(늘 시작 못 함). 실제 서비스 주인은 SY·BA·TrustedInstaller가 나옴(K1) | 서비스 주인 확인 0 | 판정(○): `O:svc` + 계획 DACL, `O:LS…`, `O:S-1-5-19…`, `O:IU…`, `O:S-1-5-21-1-2-3-1001…`, `O:S-1-5-80-956008885-…`(TrustedInstaller — D-S2) → 거부. `O:LS` + 계획 DACL + `(A;;RC;;;OW)` → 거부. 주인 없는 `service_sddl()` 그대로 → D-S2 (가)면 **거부**(그래서 긍정 전제는 반드시 주인을 붙인 판). 긍정 전제: 계획 SD(주인 SY)·`O:BA` 판 → 허용, `O:BA` + `(A;;GA;;;OW)` → 허용(주인 BA), 그룹 칸 `G:LS`가 있어도 허용(그룹은 판정에 영향 없음). 실제(✕): 설치 뒤 `sumun-collector` SD의 주인 ∈ {SY, BA}(일반 권한 `QueryServiceObjectSecurity(OWNER)`로 확인 가능) | ○ / 실제 ✕ | K1·K10·K13·F6 | NET-5b(판정) + NET-5d(실제 주인) |
| S8 | 치명 | **NULL DACL·DACL 없음**: `SetServiceObjectSecurity`에 NULL DACL이 걸리면 누구나 0xF01FF(K10). ACE를 돌며 "위험 ACE 없음"을 보는 판정은 ACE 0개라 통과시킴 | 없음 | 판정(○): `O:SYG:SYD:NO_ACCESS_CONTROL`, `O:SY`(D 없음), `O:SYD:AINO_ACCESS_CONTROL` → **거부**. 긍정 전제: 빈 DACL `O:SYD:`는 NULL과 **다르게** 다룸(남에게 아무것도 없음 → 판정은 허용이지만, svc의 RC도 없어 실제로는 읽기가 5 → S12의 "확인 못 함"으로 감) | ○ | K10·K11·F7 | NET-5b |
| S9 | 중간 | **상속 플래그**: 서비스 개체는 자식이 없지만 실제 SD에 CI·OICI가 붙은 ACE가 있다(K2 — 25개). 상속 전용(IO) ACE는 그 개체에 권한을 주지 않는다(K10). 판정이 "CI 붙은 ACE = 상속용이니 무시"로 보면 효력 있는 ACE(CI만 — IO 없음)를 놓침 | 없음 | 판정(○): `(A;CI;DC;;;IU)`·`(A;OICI;WD;;;SU)` → 거부(IO 없는 CI는 효력 있음). `(A;CIIO;DC;;;IU)` → D-S6대로. 긍정 전제: `(A;OICI;CCLCSWLOCRRC;;;SY)`·`(A;CI;LC;;;IU)` → 허용 | ○ | K2·K10·F8 | NET-5b |
| S10 | 중간 | **같은 주체 여러 ACE·모르는 비트**: 권한은 ACE마다 합쳐진다 — 주체마다 첫 ACE만 보면 `(A;;LC;;;IU)(A;;DC;;;IU)`의 DC를 놓침. 서비스에 뜻 없는 비트(0x200~0x8000, SYNCHRONIZE 0x100000, ACCESS_SYSTEM_SECURITY 0x1000000, MAXIMUM_ALLOWED 0x2000000)는 OS가 16진 그대로 둔다(K11) | 없음 | 판정(○): `(A;;LC;;;IU)(A;;DC;;;IU)` 거부, `(A;;LCRC;;;svc)(A;;0x2;;;s-1-5-80-4165368911-…)` 거부. `(A;;0x200;;;IU)`·`(A;;0x100000;;;IU)`·`(A;;0x1000000;;;IU)` → D-S6대로. 긍정 전제: `(A;;LC;;;IU)(A;;RC;;;IU)` → 허용(합쳐도 읽기 계열뿐) | ○ | K11·F10·D-F7 | NET-5b |
| S11 | 낮음 | **레이블·SACL을 판정 입력에 요구**: SACL은 특권 없이 못 읽는다(K5 — 1314·5). 판정이 SACL을 요구하면 서비스(SeSecurityPrivilege 없음 — net3c C4)에서 늘 "확인 못 함". 레이블은 권한을 줄 수 없다 | 없음 | 판정(○): 계획 SD(주인 SY) + `S:(ML;;NW;;;HI)` → 허용(레이블이 판정을 바꾸지 않음), `(A;;DC;;;IU)S:(ML;;NW;;;SI)` → 거부. 읽기(가짜 SCM 기록 ○): 질의하는 정보는 주인·DACL(필요하면 그룹)뿐 — SACL·ACCESS_SYSTEM_SECURITY 요청 0 | ○ | K5·F9 | NET-5b |

### 1-2. 무엇을 언제 읽나·자기 시험

| # | 심각도 | 사례 | 지금(현재 코드) | 기대(관찰할 수 있는 결과) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|---|
| S12 | 중간 | **못 읽음 구별**: SCM 연결 실패, 서비스 없음(1060 — K12), 지우기 표시됨(1072 — 제거 중 [추측]), 읽기 거부(5 — svc의 RC를 뺀 SD, 빈 DACL S8), 이름 틀림(123), 크기 질문 뒤 커짐(122 반복), 글자 변환 실패, 종료 중(1115 [추측]). 못 읽음을 "확인 통과"로 보면 **RC를 빼는 것만으로 확인이 꺼짐**. "틀림"과 같은 번호로 보내면 원인을 못 찾음 | SD 읽기 없음 | 가짜 SCM(○): 위 각 오류 → **세션 0·STOP 0·기록 쓰기 0**, 고정 줄 번호 = D-S7의 "SD 확인 못 함" 번호(SD 틀림·키 번호 0x2000_0004/5·0x2000_0001~3과 다름). 122를 계속 돌려주는 가짜 → 정한 횟수 뒤 "확인 못 함"(끝없는 다시 묻기 0, 패닉 0). 긍정 전제: 계획 SD(주인 SY)를 돌려주는 가짜 → 세션 시작 1번. 디버그 `--etw`(메모리 기록 — 서비스로 돌지 않음)는 SCM 확인 호출 0, 세션 시작 1번(1060으로 시작 못 하지 않음 — 긍정 전제). 실제(✕): 설치된 서비스로 돌 때 SD 읽기 성공(svc에 RC — I33) | ○ / 실제 ✕ | I33·F12·D-F8·K12 | NET-5b |
| S13 | 높음 | **해석만 / 자기 시험만**: 해석(S1~S11)은 OS와 어긋날 수 있다(조건·모르는 종류·숨은 주인 권한). 자기 시험은 **서비스 토큰의 답만** 준다 — 서비스 토큰에 IU가 없으니 `(A;;DC;;;IU)`는 자기 시험으로 못 봄. 또 `OpenServiceW(MAXIMUM_ALLOWED)`는 늘 열리고 받은 권한을 물을 수 없다(K6) — 그것으로 "열렸으니 깨끗/위험"을 판단하면 늘 같은 답. 자기 시험으로 연 쓰기 핸들(DC·WD)을 어떤 호출에라도 쓰면 그 자체가 설정 바꾸기 | 없음 | D-S3대로. 추천 (다)이면 가짜 SCM(○): 해석 "허용" + 자기 시험에서 F21 비트(D-S1 (나)면 I8 비트) 중 하나라도 열림 → 거부. 해석 "거부" + 자기 시험 깨끗 → 거부. 긍정 전제: 해석 허용 + 자기 시험이 LC·RC만 열림 → 세션 시작 1번. 자기 시험이 `MAXIMUM_ALLOWED`를 판단 근거로 쓰지 않음(가짜가 MAX 열기에 "열림"을 주어도 판정 같음). 자기 시험 핸들로 부르는 SCM 호출 = 닫기뿐(가짜가 `ChangeServiceConfig*`·`SetServiceObjectSecurity`·`ControlService`·`DeleteService`·`StartService` 호출 수 0을 셈). 일반 권한 실제(○ — 시험 빌드에서만 이름을 바꿀 수 있을 때, S19): 내 토큰에 WP가 열리는 Windows 서비스(16개 — K6)를 대상으로 하면 자기 시험이 WP "열림"을 보고(I8 비트 탐지의 긍정 전제), EventLog류(LC·RC만)는 위험 비트 0. 실제(✕): 서비스로 돌 때 자기 서비스 DC·SD·WD·WO(·RP·WP·DT·CR) 열기 5, LC·RC 0 | △ | F13·K6·K7·K10 | NET-5b |
| S14 | 높음 | **모든 길·차례**: SD 확인을 원천 시작에만 두면 서비스 시작 정리(`load` → STOP)가 확인 없이 돌고, 정리에만 두면 세션마다의 `Record::start`가 확인 없이 지남(K13). 키 확인과 SD 확인 중 하나만 지나도 기록을 읽고 씀. 둘 다 틀리면 어느 번호가 나올지 그때그때 다름 | 키 확인만 있음(K13) | 가짜 SCM + 가짜 저장소 + 가짜 제어기(○): SD "틀림"일 때 ⓐ 서비스 시작 정리 ⓑ 정리가 기록을 못 넘긴 판의 첫 앱 연결 ⓒ 둘째·셋째 앱 연결 — **모든 길에서 STOP 0, 저장소 쓰기 0(D-R1 덮어쓰기 포함), StartTrace 0**, 붙은 앱이 고정 줄을 2초 안에 받음, 서비스 상태는 D-S5대로. SD 확인은 net3c 확인(C2~C5) **뒤**, 기록 읽기 **앞**(호출 차례 기록). 키 "틀림" + SD "틀림" → 같은 입력에 늘 같은 번호(차례 고정 — 10번 돌려 같음). 긍정 전제: 키·SD 모두 허용 → 기록된 이름 STOP 1번, 시작 1번. net3c 확인 실패면 SD 확인 호출 0 | ○(가짜) / 실제 ✕ | F15·C25·K13 | NET-5b |
| S15 | 중간 | **다시 확인과 회복·무엇을 보나**: 시작 때 한 번만 보면 ⓐ 관리자가 SD를 고쳐도 서비스를 다시 띄울 때까지 시작 못 함 ⓑ 시작 때 맞던 SD를 관리자 도구·그룹 정책(서비스 보안 설정 [추측])이 나중에 넓혀도 계속 수집. SD는 레지스트리 `Security` 값에도 저장되지만(그 키 ACL은 NET-3f F11) SCM이 **지금 쓰는** SD와 다를 수 있다(값을 바꾸면 다음 부팅에 반영 [추측]) — 레지스트리 값을 해석해 대신하면 지금 효력 있는 SD를 못 봄 | 없음 | D-S4대로. 추천 (가)이면 가짜(○): 첫 연결 SD "틀림"(StartTrace 0) → "허용"으로 바꾼 뒤 다음 연결 → 정리·시작 1번(긍정 전제). 첫 연결 "허용"(시작 1번) → 끊기 → "틀림" → 다음 연결 StartTrace 0·고정 줄. 판정 호출 수 ≤ 세션 시작 시도 수 + 1. SD 입력은 SCM 질의 결과(가짜 SCM 자리)이고, 레지스트리 `Security` 값 읽기 호출 0 | ○ | F16·K13 | NET-5b |
| S16 | 낮음 | **흉내 낸 스레드에서 확인**: `OpenSCManager`·`OpenService`는 스레드 토큰으로 돈다 — 앱 신원 확인 중(흉내 중)에 하면 **앱 사용자(IU)의 권한**을 보거나 식별 수준이라 실패(1346 [추측]). 지금 키 확인은 흉내 중이면 확인하지 않는다(K13) — SD 확인을 그 밖 자리에 두면 깨지는 회귀 | 없음 | 가짜(○): "흉내 중" 표시를 넣은 판 → SD 확인 결과 = "확인 못 함"(허용 0), SCM 호출 0. 실제(✕): 일반 사용자 앱이 붙은 채의 판정 = 앱 없이 본 판정 | △ | F18·K13 | NET-5b |
| S17 | 중간 | **어느 서비스를 누구에게 묻나**: 확인할 서비스 이름을 인자·환경 변수·ServiceMain 인자·파일에서 받으면 다른(깨끗한) 서비스의 SD를 보게 할 수 있음. 이름은 대소문자를 가리지 않는다(K12). SCM 연결에 기계 이름을 주면 **다른 PC의 SCM**(바깥 연결)에 묻게 됨. 확인 기능을 넣으며 수집기 릴리스에 바꾸기 API가 섞이면 수집기(LS)가 자기 등록을 바꿀 코드를 가짐(I19) | 수집기 릴리스에 SCM 질의 없음 | 가짜 SCM 기록(○): 묻는 서비스 이름 = `SERVICE_NAME`(`sumun-collector`) 한 가지, 기계 이름 = 없음(로컬), DB 이름 = 없음 또는 `ServicesActive`. 환경 변수 `SUMUN_*`·ServiceMain 인자를 준 판도 묻는 이름 같음. 릴리스 글자(○): `ChangeServiceConfigW`·`ChangeServiceConfig2W`·`SetServiceObjectSecurity`·`CreateServiceW`·`DeleteService`·`ControlService`·`StartServiceW` 0, `\\`로 시작하는 기계 이름 글자 0. 긍정 전제: `OpenSCManagerW`·`OpenServiceW`·`QueryServiceObjectSecurity`·`sumun-collector` 글자 ≥1 | ○ | I19·K12·C24 | NET-5b |
| S18 | 중간 | **SCM 호출의 시간·자원**: 서비스 시작 중(START_PENDING, 기다림 힌트 3000ms — `svc_win.rs:134`)에 SCM 호출이 늦거나 막히면 SCM이 시작 시간 초과로 봄. 부팅 때 자동 시작 서비스가 몰릴 때 SCM이 바쁨 [추측]. 세션마다 여는 SCM·서비스 핸들(자기 시험 비트마다 하나)을 오류 길에서 닫지 않으면 쌓임. 앱이 붙었다 떨어지기를 되풀이하면 SCM 질의가 늘어남 | 없음 | 가짜 SCM(○): 앱 붙기·떨어지기 200번 → 판정 호출 ≤ 시작 시도 + 1, 연 핸들 수 = 닫은 핸들 수(오류 길 포함 — 단계마다 실패를 넣은 판), 판정 한 번 100ms 안(가짜 지연 0일 때). 가짜가 응답을 늦추는 판의 처리는 D-S5·D-S4를 따르되 끝없는 기다림 0. 실제(✕): 부팅 자동 시작에서 서비스 RUNNING까지 시간 초과 0(이벤트 7000·7009 0 — 관리자 이벤트 로그) | ○ / 실제 ✕ | F16·F22 | NET-5b + NET-5d |

### 1-3. 시험 길·표시·처리

| # | 심각도 | 사례 | 지금(현재 코드) | 기대(관찰할 수 있는 결과) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|---|
| S19 | 높음 | **판정을 건너뛰거나 바꾸는 시험 길이 릴리스에 남음**(F19의 SD판): 시험용 "서비스 이름 바꾸기"·"SD 글자 주입"·"확인 끄기"가 인자·환경 변수·ServiceMain 인자·파일로 릴리스에서 켜지면, 깨끗한 다른 서비스를 보게 하거나 확인을 끈 채 수집 | 없음 | 릴리스 글자(○): 시험 이름 바꾸기·SD 주입·확인 끄기에 쓰는 글자(작업자가 정한 것) 0. 긍정 전제: S17의 OS 호출 이름 ≥1. 환경 변수·ServiceMain 인자를 준 판도 판정 결과 같음(가짜) | ○ | F19·S17 | NET-5b |
| S20 | 낮음 | **이유가 섞임**: SD 틀림·SD 확인 못 함을 키 번호(0x2000_0004·5)나 "읽지 못함"(0x2000_0001)과 같은 번호로 보내면 사용자가 "레지스트리 문제"로 오해. 고정 줄에 SD 글자·SID를 넣으면 길이·노출 | 없음 | 가짜(○): D-S7대로 번호가 정해지고(추천이면 둘 다 새 번호, 서로 다르고 0x2000_0001~5와 다름, 고객 비트 0x2000_0000 있음), 고정 줄 = 지금 `start_failed_line` 꼴(SD 글자·SID 0). 긍정 전제: 허용 판에서 이 번호 0번 | ○ | F20·K13 | NET-5b |
| S21 | 중간 | **시험 계정과 서비스 계정의 차이**(시험이 거짓으로 통과): 일반 권한에서 실제 SCM으로 자기 시험하면 모든 서비스에서 F21 비트가 늘 5(K6) — 판정 코드가 고장 나도 "깨끗". 관리자 콘솔이면 BA라 늘 전체 → 늘 거부. 실제 `sumun-collector`는 지금 없어 1060(K12) | 없음 | 자동 시험(○): 판정·자기 시험·오류를 **바꿔 넣을 수 있는 자리**(가짜 SCM)로 S1~S16 입력을 넣음 — 실제 SCM의 자기 시험 결과에 기대는 거부 assertion 0. 변이 확인: 자기 시험을 "늘 깨끗"으로 바꾼 판, 해석을 "늘 허용"으로 바꾼 판, 못 읽음을 "통과"로 바꾼 판 각각에서 S1·S8·S12·S13의 거부 assertion이 실패함 | ○ | F14·K6 | NET-5b |
| S22 | 중간 | **설치 계획 SD와의 교차**(I8·I33의 NET-5b 몫): 설치기 기대(NET-5 계획 SD)와 수집기 판정이 다른 글자를 보면 "설치는 성공, 수집기는 영영 시작 못 함" 또는 반대로 "설치기는 통과, 수집기는 위험 SD 통과". 실제 Windows 서비스 SD 꼴로 판정 경계를 확인 | 계획 SD 글자만 있음(K13) | 판정(○): 계획 SD(주인 SY)와 OS 정규형 → 허용(S1 긍정 전제와 같음), `O:BA` 판 → 허용. 실제 서비스 꼴(K1~K4 원문): ⓐ Windows 흔한 꼴 148개 모양(IU·SU에 `CCLCSWLOCRRC` — CR 포함, 주인 SY) → D-S1 (나)면 **거부**, (가)면 허용 ⓑ DoSvc 꼴(다른 서비스 SID에 `DCWPRC`) → 거부 ⓒ AppXSvc 꼴(주인·ACE 모두 TrustedInstaller 전체) → 거부 ⓓ lfsvc 꼴(조건 `LCRPWP`를 IU에) → D-S1 (나)면 거부, (가)면 허용 ⓔ `D:(A;;CCLCLORC;;;AU)(A;;CCDCLCSWRPWPDTLORCWDWO;;;SY)(A;;CCLCSWRPWPDTLORCWDWO;;;BA)(A;;CCLCRPLO;;;BU)`(4개 꼴, 주인 SY) → (나)면 거부(BU RP), (가)면 허용 | ○ | I8·I33·D-I2·K1~K4 | NET-5b |
| S23 | 중간 | **틀렸을 때 수집기가 하는 일**: 수집기는 SD를 고칠 권한이 없어야 하고(있으면 그 자체가 S1), 고치려 들면 `SetServiceObjectSecurity`가 수집기에 들어감. 서비스를 멈춰도 **약한 SD는 남는다** — 남(이웃)이 DC를 가졌다면 수집기가 돌든 멈췄든 `ChangeServiceConfig`로 SYSTEM 길이 열려 있음. 수집기가 할 수 있는 것은 자기 공격면(ETW 해석 — B11)을 줄이고 원인을 보여 주는 것뿐 | 없음 | D-S5대로. 추천 (가)이면 가짜(○): SD 틀림 → 서비스 RUNNING 유지, 세션 0, 고정 줄. 어느 판에서든 수집기의 SD·설정 바꾸기 호출 0(S13·S17과 같은 셈). 실제(✕ — PC 변경 ⑤, 사용자 확인 필요): 관리자가 `sc sdset sumun-collector "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;LCRC;;;IU)(A;;LCRC;;;svc)(A;;DC;;;IU)"` → 다음 앱 연결에서 고정 줄(SD 틀림 번호), ETW 세션 0 → 계획 SD로 되돌림 → 다음 연결에서 세션 1개(회복 — 긍정 전제). 실측 끝에 `sc sdshow`가 계획 SD 정규형과 같음(남은 변경 0) | ○ / 실제 ✕ | D-F5·D-C9·S1 | NET-5b + NET-5d |
| S24 | 낮음 | **자기 시험이 남기는 감사 기록**: 서비스 SD의 SACL에 실패 감사가 있으면(Windows 기본값에 있다고 앎 [추측] — 특권 없이 못 읽어 확인 못 함, K5) 자기 시험의 실패 열기(DC·WD…)가 세션마다 보안 로그에 남을 수 있음(개체 접근 감사가 켜진 PC) | 없음 | 가짜(○): 세션 한 번의 자기 시험 열기 횟수 ≤ D-S1이 정한 비트 수 + 읽기 확인 몇 번(정한 상한). 실제(✕): 관리자 실측에서 `sc sdshow sumun-collector`의 `S:` 부분 기록, 감사가 켜진 PC면 앱 연결 10번에 보안 로그 4656 증가 수 기록(판정 아님 — [탐색]) | ○ / 실제 ✕ | K5 | NET-5b + NET-5d |

사례 수: 치명 2(S1·S8) / 높음 8(S2·S3·S5·S6·S7·S13·S14·S19) / 중간 10(S4·S9·S10·S12·S15·S17·S18·S21·S22·S23) / 낮음 4(S11·S16·S20·S24). 합 24.

- 이전 사례와의 관계
  - net3f **F21** → S1(그대로 + 남의 범위를 허용 목록 밖 전부로)·S22(계획 SD를 긍정 전제로). F21의 "실제" 칸(`sc sdshow`·`OpenService(SERVICE_CHANGE_CONFIG)` 5)은 S13·S23의 실제 칸으로 이어 씀.
  - net5 **I8** → S1·S22(I8의 "SY·BA 밖 RP·WP·DT·CR 0"은 F21보다 넓다 — D-S1에서 고름). **I33** → S12(svc의 RC가 없으면 "확인 못 함")·S13 실제 칸. **D-I2** → S22(계획 SD 글자). **I19** → S17(수집기 릴리스 금지 API에 `ChangeServiceConfigW`·`ControlService`·`StartServiceW`를 더함 — I19 목록에 없던 것).
  - net3c **C6·D-C2** → S22 ⓐ·ⓓ(CR·조건 시작을 남에게 준 꼴을 D-S1 (나)면 거부). **D-C9** → D-S5의 선택지 (나).
  - net3f F2~F10·F12~F20·F22의 키 판정 사례 → S2~S21에서 서비스 권한표로 다시 씀. **키 권한표를 그대로 쓰면 틀린다**는 것이 S2·S3의 핵심(K8·K9).
  - 새 사례: S2(키·서비스 권한표 차이), S3(서비스 G* 매핑), S7의 "계획 SD에 주인 칸 없음·도우미가 주인을 안 봄", S13의 "MAXIMUM_ALLOWED 무의미", S15의 "레지스트리 Security 값 대신 SCM 질의", S17(묻는 대상·기계 이름), S18(START_PENDING 중 SCM 호출), S23(멈춰도 약한 SD는 남음), S24(감사 기록).

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-S1 | **남(SY·BA 밖)에게 허용할 서비스 권한의 범위**(S1~S3·S22) | (가) F21대로 — DC·SD·WD·WO(와 이를 포함하는 GA·GW·KA·KW·FA·FW·16진)만 거부, 시작·멈춤·정지·사용자 제어(RP·WP·DT·CR)는 허용 / (나) I8대로 — 남에게는 읽기 계열(CC·LC·SW·LO·RC)만, RP·WP·DT·CR도 거부 / (다) 계획 SD와 글자까지 똑같아야 허용 | (나) | 웹으로 치면 (가)는 "관리자 페이지 권한만 막고 서버 끄기 버튼은 누구나", (나)는 "남은 보기만"입니다. 우리 계획 SD는 이미 (나)를 지키므로 잘못 거부될 일이 없고, NET-5가 설치 뒤 바깥에서 보는 기대(I8의 `sc sdshow` — RP·WP·DT·CR 0)와 수집기 안의 판정이 **같은 규칙**이 되어 헷갈리지 않습니다. 남이 멈춤(WP)을 가지면 악성 프로그램이 수집을 꺼 자기 연결을 숨길 수 있습니다(D6). (다)는 관리자가 무해한 ACE(예: 다른 관리 도구의 조회)를 더해도 시작 못 해 지나치게 깨지기 쉽습니다. **F21의 기대를 넓히는 것이므로 O93대로 NET 보고서 결정 항목에 올립니다**. 서비스 자신(svc)도 남과 같은 규칙(읽기 계열만)으로 봅니다 |
| D-S2 | **주인을 확인하나**(S7) | (가) 주인·DACL을 함께 질의해 주인 ∈ {SY, BA}만 허용(TrustedInstaller 안 됨 — D-F9와 같게) / (나) DACL만 보고 주인은 안 봄(도우미가 DACL만 걸고 DACL만 다시 읽는 지금 방식) | (가) | 주인은 DACL과 상관없이 DACL을 다시 쓸 수 있습니다(K10 — 빈 DACL에서도 WRITE_DAC). 주인을 보지 않으면 "주인 = 수집기 자신"인 SD를 통과시켜, 수집기가 스스로 설정 바꾸기 권한을 줄 수 있습니다. 질의는 READ_CONTROL 하나로 주인까지 받으므로 비용이 없습니다. 다만 **실제 설치에서 주인이 SY·BA인지 아직 모릅니다**(K1은 다른 서비스들 — SY 268개) — NET-5d에서 확인하고, 아니면 도우미가 주인도 걸어야 합니다(§3 재배정 후보) |
| D-S3 | **어떻게** 확인하나(S13) | (가) SD 글자 해석만 / (나) 서비스 토큰으로 비트마다 열어 보는 자기 시험만 / (다) 둘 다, 하나라도 틀리면 거부 | (다) | net3f D-F1과 같은 이유입니다. 해석만 하면 OS가 다르게 푸는 특이한 글자(조건·주인 숨은 권한)를 놓칠 수 있고, 자기 시험만 하면 **서비스 토큰에 없는 그룹(IU — 대화형 사용자)**에 준 권한을 모릅니다. 실험에서 SCM의 판단이 표준 접근 검사와 4,743건 모두 같았으므로(K7) 두 방법이 서로를 확인해 줍니다. 자기 시험은 `MAXIMUM_ALLOWED`가 아니라 비트마다 열어야 합니다(K6 — MAX는 늘 열리고 무엇을 받았는지 물을 수 없음) |
| D-S4 | **언제** 확인하나(S14·S15) | (가) 서비스 시작 때 + 세션을 새로 시작할 때마다(키 확인과 같은 자리 — D-F4) / (나) 서비스 시작 때 한 번 / (다) (가) + 세션 도중에도 주기적으로 | (가) | 키 확인과 같은 때에 하면 사용자가 이해하기 쉽고, 관리자가 고친 뒤 서비스를 다시 띄울 필요가 없습니다. SCM 질의는 가볍고(이 실험에서 284개 서비스 × 20번 열기를 한 번에 함) 세션 시작은 앱이 붙을 때만이라 횟수도 적습니다. (다)는 세션 도중 끊김을 만들고, 도중에 SD를 바꿀 수 있는 주체는 이미 SY·BA(또는 판정이 막는 남)뿐이라 얻는 것이 작습니다 |
| D-S5 | **틀렸을 때 서비스 상태**(S14·S23) | (가) D-F5와 같게 — 서비스는 RUNNING, 앱이 붙으면 고정 줄만, ETW 세션 0 / (나) net3c D-C9처럼 STOPPED + 1066 + 번호(서비스 시작 때 틀리면) / (다) 남에게 준 위험 권한이면 (가), **서비스 자신(svc)**이 위험 권한을 가졌으면 (나) | (가) | 서비스를 멈춰도 약한 SD는 그대로 남아 남의 SYSTEM 길은 닫히지 않습니다(S23). 수집기가 줄일 수 있는 것은 자기 공격면(ETW 이벤트 해석)이고, 세션을 안 열면 그 입력이 없습니다. 앱에 "왜 안 되는지"가 바로 보이고 키 확인과 같은 동작이라 일관됩니다. (다)는 "수집기 자신이 뚫리면 곧바로 SYSTEM"인 경우를 더 줄이지만 길이 둘로 갈려 시험이 늘어납니다 — 관리자 실측에서 파이프 쪽 입력이 커지면 다시 볼 일로 보고서에 적기를 권합니다 |
| D-S6 | **모르는 비트·상속 전용 ACE·조건 ACE**를 어떻게 보나(S3·S5·S9·S10) | (가) 엄격 — 모르는 비트(0x200~0x8000·SYNCHRONIZE·ACCESS_SYSTEM_SECURITY·MAXIMUM_ALLOWED)는 위험으로, 상속 전용 ACE·조건 ACE·객체 ACE는 효력 있는 ACE와 같은 규칙으로 / (나) OS 계산대로 — 상속 전용·GUID 객체 ACE는 무시, 모르는 비트는 무시 | (가) | 서비스 개체는 자식이 없어 상속 전용 ACE가 뜻이 없지만(K10), 우리 SD는 설치기가 만들므로 이런 것이 들어갈 이유가 없습니다 — 단순한 모양만 통과시키면 판정 코드가 짧고 안전합니다(키 쪽 D-F3·D-F7·D-F2와 같은 생각). 조건 ACE는 실제 Windows 서비스에 있지만(K2) 조건이 참이면 권한을 줍니다 |
| D-S7 | **이유 번호**(S12·S20) | (가) 새 번호 둘 — "서비스 SD 틀림"·"서비스 SD 확인 못 함"(키 번호 0x2000_0004·5와 다름) / (나) 키 번호를 같이 씀 | (가) | 사용자·지원하는 사람이 "레지스트리 키 문제"인지 "서비스 권한 문제"인지 번호만 보고 압니다. 고치는 방법(레지스트리 편집 대 `sc sdset`)이 다르기 때문입니다 |
| D-S8 | **못 읽을 때**(S12) | (가) 틀림과 같이 세션 시작 안 함(번호는 D-S7의 "확인 못 함") / (나) 확인을 건너뛰고 시작 | (가) | 못 읽는 것을 통과시키면 "svc의 읽기 권한을 빼 두기"가 곧 확인 끄기가 됩니다(net3f D-F8과 같음). 정상 설치에서는 svc에 RC가 있어(D-I2) 읽힙니다 |
| D-S9 | **시험 방법**(S13·S19·S21) | (가) 판정·흐름은 가짜 SCM으로만 / (나) (가) + 실제 SCM 읽기 길을 일반 권한으로 시험(시험 빌드에서만 대상 서비스 이름을 바꿔 이미 있는 Windows 서비스 — 예 EventLog·WP가 열리는 서비스 — 를 읽기만) / (다) 실제 `sumun-collector`로만(관리자 설치 뒤) | (나) | 가짜만 쓰면 실제 OS 호출(크기 질문·글자 변환·비트별 열기)의 실수를 못 잡습니다. 이미 있는 Windows 서비스는 일반 권한으로 **읽기만** 해도 실제 SD·실제 열기 결과(WP·CR 열림 16·249개 — K6)를 주므로, 바꾸는 것 없이 실제 길의 긍정 전제가 됩니다. 단, 이름을 바꾸는 길은 릴리스에 없어야 합니다(S19 — 바이트 검사로 확인). (다)는 PC 변경이라 NET-5d에서만 합니다 |

## 3. 배정 요약

- **NET-5b**: S1~S24 전부의 판정·가짜·릴리스 글자 몫. net3f F21(판정 몫)·net5 I33(판정이 RC로 읽기)의 NET-5b 몫은 이 단위.
- **NET-5d(관리자 실측 — PC 변경 ⑤, 사용자가 실행)**: S7 실제 주인 ∈ {SY, BA}(일반 권한 질의로 확인 가능, 설치 뒤), S12·S13 실제(서비스 토큰의 읽기·비트별 열기 — 결과는 앱이 세션을 여는지·고정 줄로 간접 관찰), S16 실제, S18 부팅 자동 시작 시간 초과 0, S23 실제(`sc sdset`으로 틀린 SD → 고정 줄 → 되돌림 → 회복, 끝에 남은 변경 0), S24 `S:` 부분과 감사 기록([탐색]). net3f F21·net5 I8의 "실제" 칸과 같은 설치 위에서.
- **다른 노드로 재배정할 후보(O28 — NET 보고서 결정 항목에 올리기를 권함)**
  - S7의 "서비스 SD 주인을 아무도 정하지 않음": NET-5d에서 주인이 SY·BA가 아니면 등록 도우미(NET-5c)가 주인도 걸고 다시 읽기에 주인을 넣어야 한다. 지금 도우미의 다시 읽기는 DACL만 비교한다(K13). [추측: SCM이 SY를 줄 것 — K1의 268개]
  - S17의 수집기 릴리스 금지 API 목록 확장(`ChangeServiceConfigW`·`ControlService`·`StartServiceW`)은 NET-5c I19의 바이트 검사에 이어 붙이는 일 — NET-5b 시험으로 두어도 됨.
  - D-S1 (나)를 고르면 F21의 기대를 넓히는 것(O93) — 결정 항목에 기록.
- **새 공격면 판단(O59·O92 참고용)**: NET-5b는 **새 바깥 연결을 만들지 않는다** — SCM 질의는 같은 PC의 서비스 제어 관리자에 대한 로컬 호출이고, 기계 이름을 주지 않는 것을 S17이 확인한다. **새 사용자 확인 창도 없다**. 새 입력은 "SCM이 준 자기 서비스 SD 글자"와 (D-S3 (나)·(다)면) "자기 시험의 비트별 열기 결과", 새 출력은 고정 줄의 새 번호(D-S7)뿐이다. 다만 수집기(LS) 실행 파일에 SCM 호출이 **처음으로** 들어가므로(지금은 디스패처·상태 알림만) S13·S17·S19의 "바꾸기 호출 0"이 이 노드의 경계 검사다.

### 일반 권한으로 자동 판정할 수 있는 것

- 전부 ○: S1~S11(판정 함수에 SDDL 글자 — 계획 SD(주인 SY)·K1~K4의 실제 글자를 긍정 전제로), S12·S14·S15·S20·S21(가짜 SCM + 가짜 저장소 + 가짜 제어기), S17·S19(릴리스 바이트·가짜 기록), S22(판정 교차).
- 판정·가짜로 ○, 실제는 ✕: S7(실제 주인), S12, S13(가짜 + D-S9 (나)면 이미 있는 Windows 서비스로 실제 읽기 ○), S16, S18, S23, S24.
- "없음"을 보는 검사의 긍정 전제: S1 계획 SD(주인 SY)·정규형·`O:BA` 판·읽기 계열만 준 판 허용, S2 `(A;;LCRC;;;IU)` 허용(키 표면 거부되는 판), S3 서비스 `GR` 허용, S4 `(A;;RC;;;WD)`·소문자 svc 판 허용, S5 조건 읽기 ACE 허용, S6 무관한 거부 ACE 허용, S7 주인 SY·BA·`G:LS` 허용, S8 빈 DACL은 NULL과 구별, S9 CI 붙은 읽기 ACE 허용, S10 합쳐도 읽기뿐인 판 허용, S11 레이블 있어도 허용, S12 계획 SD 가짜 → 시작 1번·디버그 시작 1번, S13 LC·RC만 열림 → 시작 1번·WP 열리는 Windows 서비스에서 탐지 ≥1, S14 허용이면 STOP·시작 1번, S15 고친 뒤 시작 1번, S17·S19 SCM 질의 API 글자 ≥1, S20 허용이면 새 번호 0번, S23 되돌린 뒤 세션 1개.

## 4. 한계

- 관리자·LOCAL SERVICE·실제 `sumun-collector` 서비스로는 실험하지 않았다(지금 등록되어 있지 않음 — K12). 다음은 [추측]이며 관리자 실측(NET-5d)이 필요하다.
  - `CreateService`로 만든 서비스 SD의 **주인**(SY일 것 — K1)과 기본 DACL·SACL(K3 꼴과 실패 감사 ACE일 것), `SetServiceObjectSecurity(DACL만)` 뒤 DACL 제어 비트(`P`·`AI`가 붙는지).
  - SCM이 주인의 숨은 권한(RC·WRITE_DAC)을 표준 접근 검사대로 주는지(K10은 `AccessCheck`의 결과 — 주인이 나인 서비스를 만들 수 없어 실제 SCM으로는 못 봄).
  - SCM이 `SetServiceObjectSecurity` 때 ACE의 일반 권한을 서비스 매핑으로 바꿔 저장하는지(K9 — 저장된 G* 0이 간접 근거).
  - 서비스 토큰(LS + svc + SU·AU·BU·WD·ALL SERVICES 등 — net3f K12)으로 자기 서비스를 READ_CONTROL·비트별로 여는 결과, SCM 연결(SC_MANAGER_CONNECT — net5 P10의 AU 연결로 될 것).
  - START_PENDING 중(ServiceMain 안) SCM 질의가 막히지 않는지, 부팅 때 지연(S18), 종료 중 오류 번호(1115), 제거 중 지우기 표시 뒤 오류 번호(1072 — S12).
  - 레지스트리 `Security` 값과 SCM이 쓰는 SD의 관계(값을 바꾸면 다음 부팅에 반영 — S15), 그룹 정책 "시스템 서비스" 보안 설정이 서비스 SD를 바꾸는지.
  - `SERVICE_CHANGE_CONFIG`로 계정을 LocalSystem으로 바꿀 수 있는지(F21·S1의 피해 — MS 문서 기준).
  - 서비스 권한 비트의 뜻(K8)과 서비스 일반 매핑 값(K9의 `GENERIC_*` 숫자)은 MS 문서 기준이다. 실험 ②의 비트별 열기·AccessCheck 일치(K7)와 ⑥의 매핑 결과가 간접 근거다.
- SC 핸들의 받은 권한을 물어볼 수 없다는 것(K6)은 [추측] — `NtQueryObject` 등으로 시도하지 않았다.
- K4의 셈은 이진 ACL과 서비스 매핑으로 했지만 조건 ACE(종류 9)는 셈에서 빠졌다(허용 종류 0만 셈) — lfsvc·SEMgrSvc의 조건부 RP·WP는 I8 셈에 들지 않았을 수 있다(269는 하한).
- 이 PC는 도메인에 들지 않았다. 도메인 PC의 그룹 정책·도메인 상대 별칭(`DA`·`DU` 등)은 보지 않았다(허용 목록 밖이니 거부되는 쪽).
- 실험 스크립트는 커밋하지 않았다. 실측 근거로 인용하려면 작업자가 `[NET-5b] 실측` 커밋으로 남겨야 한다(O55). 스크립트는 실행 사이에 고쳤다(머리 "방법 결함·고침") — 고치기 전 판은 남아 있지 않다(O76: 고친 내용은 머리에 적음).
