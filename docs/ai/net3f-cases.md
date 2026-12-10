# [NET-3f] 보안 사례 — 기록 키 권한 스스로 확인(D-R5)

- 출처: 2026-12-01, 별도 컨텍스트 보안 검토 에이전트(O10·O59). NET-3f는 새 입력(키 보안 설명자를 읽어 판정), 새 거부 경로(틀리면 세션을 시작하지 않음), 새 시험 경로(판정에 넣을 보안 설명자·자기 권한 시험)를 만들므로 사례를 새로 받았다.
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net3e-cases.md`(전체), `docs/ai/net3c-cases.md`(J1~J13, C2·C6·C13·C15·C16·C19·C25·C26, D-C2·D-C5·D-C6·D-C9 줄), `src/core/trace_record.rs`, `src/core/reg_store.rs`, `src/core/svc_win.rs`, `src/core/service.rs`, `src/core/etw.rs`(원천 start·stop), `src/core/pipe_server.rs`(`client_sid` 근처), `src/collector_main.rs`.
  - 읽지 않은 것: progress.md, docs/for-me/ 전체, method-feedback.md, 커밋 본문, `test/` 폴더.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적고, 추천은 결정 표(§2)에만 둔다.
- 이 문서는 net3e-cases **R1·R2·R21**을 그대로 쓰고(가리킴), 판정을 속이는 표현·검사 범위·시점·시험 방법 쪽 사례를 더한다.
- 실험 스크립트(일반 권한. 바꾸는 것은 `HKCU\Software\sumun-net3f-review-<무작위>` 아래뿐. HKLM은 `READ_CONTROL` 읽기와 열기 **시도**만 — 쓰기 비트가 든 핸들이 열리면 받은 권한만 읽고 바로 닫음, 실제로는 하나도 열리지 않음. 서비스·시스템 설정 변경 없음, 바깥 연결 없음, 관리자 요청 없음. **커밋하지 않았다** — 근거로 인용하려면 작업자가 `[NET-3f] 실측` 커밋으로 남겨야 한다, O55):
  - `scripts/probe/net3f-review/net3f-probe.ps1` — 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3f-review\net3f-probe.ps1`
    - ① 실제 HKLM 키 SDDL(`RegGetKeySecurity`, 주인·그룹·DACL·레이블)과 서비스 키 790개·Parameters·Security 하위 키의 읽힘·주인·DACL 모양 세기 ② 일반 사용자가 HKLM 키를 `MAXIMUM_ALLOWED`·`KEY_SET_VALUE`·`READ_CONTROL`로 열기 시도(받은 권한은 `NtQueryObject`) ③ 같은 보안 설명자를 다른 글자로 쓴 판을 OS로 바이너리 → 글자 왕복(정규형) ④ HKCU 시험 키에 여러 DACL을 실제로 붙이고 내 토큰으로 `KEY_SET_VALUE`·`KEY_CREATE_SUB_KEY`·`WRITE_DAC`·`MAXIMUM_ALLOWED` 열기, CREATOR OWNER 상속, 핸들로 본 키와 경로로 다시 연 키가 달라지는 경우(이름 바꾸기 + 같은 이름 새 키) ⑥ 서비스 개체 보안 설명자(`sc sdshow`, 읽기만) ⑤ 정리.
  - 실행 3번: 1회차(①~⑤), 2회차(④의 잠김 사례를 고치고 ④-이름 바꾸기 실험을 더함), 3회차(⑥을 더함). 2·3회차는 ①~③ 줄을 걸러 보지 않았다(①~③은 1회차 값).
  - **방법 결함 1건(남은 키 있음)**: 1회차 ④의 `empty_OW_RC` 사례가 `D:P(A;;RC;;;OW)`만 붙여 **주인인 나도 DACL을 되돌리거나 지울 수 없게 됐다**(K9). `HKCU\Software\sumun-net3f-review-df09b4e6\c13`(값 없음, 빈 키)과 그 부모가 남아 있다. 지우려면 관리자가 소유권 가져오기(SeTakeOwnershipPrivilege)를 써야 한다 — 예: 관리자 regedit → 그 키 → 사용 권한 → 고급 → 소유자 바꾸기 → 지우기. 검토자는 관리자 권한을 쓰지 않으므로 **남겨 두었다**(사용자 확인 대기 목록에 올릴 것). 2회차부터는 `(A;;RC;;;OW)(A;;SD;;;<나>)`로 바꿔 지워짐을 확인했다.
  - 출력 요지(원문 줄 그대로, 긴 SID는 줄임):
    ```
    0.integrity = Mandatory Label\Medium Mandatory Level
    1.sddl[SYSTEM\CurrentControlSet\Services] = O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-…)S:AINO_ACCESS_CONTROL
    1.sddl[SYSTEM\CurrentControlSet\Services\sumun-collector] = open rc=2
    1.sddl[…\EventLog] = O:BAG:SYD:PAI(A;;KR;;;AU)(A;CIIO;GR;;;AU)(A;;KR;;;SO)(A;CIIO;GR;;;SO)(A;;KA;;;BA)(A;CIIO;GA;;;BA)(A;;KA;;;SY)(A;CIIO;GA;;;SY)S:AINO_ACCESS_CONTROL
    1.sddl[…\Dnscache\Parameters] = O:SYG:SYD:AI(…)(A;CI;KA;;;S-1-5-80-3088073201-…)(A;CI;CCDCLCSWRPRC;;;S-1-5-80-859482183-…)(…)(A;CIIOID;KA;;;CO)(…)
    1.sddl[…\Dnscache\Security] = O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIID;KR;;;IU)(A;CIID;KR;;;NS)(A;CIID;KR;;;LS)(…)(A;CIIOID;KA;;;CO)(…)
    1.scan = key_rc_fail=0 keys=790 par_exist=435 par_rc_fail=3 sec_exist=186 sec_rc_fail=33
    1.key_owners = SYx718 BAx72
    1.sec_owners = SYx152 BAx1
    1.par_owners = SYx321 BAx55 S-1-5-80-956008885-…x54 S-1-5-80-1264790548-…x1 S-1-5-80-912939802-…x1
    1.key_dacl_top = x550 AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-…)
    1.key_dacl_top = x208 (A;CI;KR;;;BU)(A;CI;KA;;;BA)(A;CI;KA;;;SY)(A;;KA;;;SY)(A;CIIO;KA;;;CO)(A;CI;KR;;;AC)(A;CI;KR;;;S-1-15-3-1024-…)
    1.sec_dacl_top = x133 AI(…서비스 키 기본 상속과 같음…)   x5 AI(A;ID;KA;;;SY)(A;CIIOID;GA;;;SY)(A;ID;KR;;;BA)(A;CIIOID;GXGR;;;BA)(A;ID;KR;;;BU)(A;CIIOID;GXGR;;;BU)
    2.max[Services | EventLog | EventLog\Parameters | Dnscache\Parameters] = rc=0 granted=0x20019     2.set[…] = rc=5     2.rc[…] = rc=0 granted=0x20000
    2.max[EventLog\Security] = rc=5   2.set = rc=5   2.rc = rc=5
    3.rt[alias_LS | full_S-1-5-19 | lower_sid s-1-5-19 | hex_subauth S-1-5-0x13 | zero_pad S-1-5-019 | lower_alias ls] = O:BAD:P(A;;KA;;;LS)
    3.rt[hex_KA 0xF003F] = (A;;KA;;;LS)   3.rt[0X2] = (A;;DC;;;LS)   3.rt[svc 0x20003] = (A;;CCDCRC;;;S-1-5-80-4165…)   3.rt[svc 0x20006] = (A;;KW;;;S-1-5-80-4165…)
    3.rt[GA] = (A;;GA;;;LS)  3.rt[GW] = (A;;GW;;;LS)  3.rt[FW] = (A;;FW;;;LS)  3.rt[FA] = (A;;FA;;;LS)  3.rt[LC] = (A;;LC;;;LS)  3.rt[WP] = (A;;WP;;;LS)
    3.rt[WD_right] = (A;;WD;;;BU)   3.rt[restricted_RC] = (A;;KW;;;RC)   3.rt[local_admin …-500] = (A;;KA;;;LA)   3.rt[machine_user …-1001] = (A;;KA;;;S-1-5-21-…-1001)
    3.rt[object_OA 무 GUID] = (A;;KA;;;LS)   3.rt[object_OA_g] = (OA;;KA;00000000-…-000000000001;;LS)   3.rt[cond_XA] = (XA;;KA;;;WD;(Exists WIN://SYSAPPID))
    3.rt[null_dacl] = O:BAD:NO_ACCESS_CONTROL   3.rt[no_D] = O:BA   3.rt[empty_dacl] = O:BAD:P   3.rt[group_only] = O:BAG:LSD:P(A;;KR;;;BU)
    4.case[GA_me] = stored=D:P(A;;KA;;;ME) | SET_VALUE rc=0 | CREATE_SUB rc=0 | WRITE_DAC rc=0 | MAX 0xf003f
    4.case[GW_me_plus_KR] = stored=D:P(A;;KW;;;ME)(A;;KR;;;ME) | MAX 0x6001f
    4.case[DC_me] = stored=D:P(A;;DCRC;;;ME) | SET_VALUE rc=0 | CREATE_SUB rc=5 | MAX 0x60002
    4.case[FW_me] = stored=D:P(A;;DCLCRPRC;;;ME) | SET_VALUE rc=0 | CREATE_SUB rc=0 | MAX 0x60016
    4.case[allow_then_deny] = stored=D:P(A;;KA;;;ME)(D;;KW;;;ME) | SET_VALUE rc=0 | CREATE_SUB rc=0 | MAX 0xf003f
    4.case[deny_then_allow] = stored=D:P(D;;KW;;;ME)(A;;KA;;;ME) | SET_VALUE rc=5 | CREATE_SUB rc=5 | WRITE_DAC rc=0 | MAX 0xf0039
    4.case[cond_true]  = stored=D:P(XA;;KA;;;ME;(Member_of {SID(WD)})) | SET_VALUE rc=0 | MAX 0xf003f
    4.case[cond_false] = stored=D:P(XA;;KA;;;ME;(Member_of {SID(SY)}))(A;;KR;;;ME) | SET_VALUE rc=5 | MAX 0x60019
    4.case[object_noguid] = stored=D:P(A;;KA;;;ME) | SET_VALUE rc=0        4.case[object_guid] = stored=D:P(OA;;KA;…01;;ME) | SET_VALUE rc=5 | MAX 0x60000
    4.case[IO_only] = stored=D:P(A;CIIO;KA;;;ME)(A;;KR;;;ME) | SET_VALUE rc=5 | MAX 0x60019
    4.case[empty_owner_me] = stored=D:P | SET_VALUE rc=5 | WRITE_DAC rc=0 | MAX 0x60000
    4.case[empty_OW_RC] (1회차) = stored=D:P(A;;RC;;;OW) | WRITE_DAC rc=5 | MAX 0x20000     4.restore[empty_OW_RC] = WRITE_DAC fail
    4.case[empty_OW_RC] (2회차) = stored=D:P(A;;RC;;;OW)(A;;SD;;;ME) | WRITE_DAC rc=5 | MAX 0x30000   4.restore = WRITE_DAC fail, delete_key=0
    4.case[OW_full] = stored=D:P(A;;KA;;;OW) | MAX 0xf003f        4.case[null_dacl] = stored=D:NO_ACCESS_CONTROL | MAX 0xf003f
    4.case[all_services] = stored=D:P(A;;KR;;;ME)(A;;KW;;;S-1-5-80-0) | SET_VALUE rc=5 | MAX 0x60019
    4.co_child = O:MED:(A;;KA;;;ME)(A;CIIO;KA;;;CO)
    4.toctou_open_h1 = 0   4.toctou_rename = 0
    4.toctou_sddl_via_h1 = D:P(A;;KA;;;ME)   4.toctou_sddl_via_path = D:P(A;;KA;;;ME)(A;;KA;;;WD)
    4.toctou_write_via_h1 = 0   4.toctou_value_in_old = x   4.toctou_value_in_new =
    6.scm_sd = dc_to_nonadmin=15 read_fail=5 total=283
    6.example = AppXSvc S-1-5-80-956008885-… CCDCLCSWRPWPDTLOCRSDRCWDWO     6.example = DoSvc S-1-5-80-3055155277-… DCWPRC
    5.delete_tree = 5 (1회차) / 0 (2·3회차)     5.base_open_after = 2 (2·3회차)
    5.left_review_keys = sumun-net3f-review-df09b4e6   (1회차가 남긴 것만 — 2·3회차 키는 지워짐)
    ```
  - 정리: 2·3회차 키(`…-e190b2ca`·`…-f8dc4103`)는 모두 지워짐. **1회차 키 `HKCU\Software\sumun-net3f-review-df09b4e6`(빈 하위 키 `c13` 하나)는 남음** — 위 방법 결함. HKLM에는 아무것도 생기지 않았다(열기 시도는 모두 5 또는 읽기 전용 0x20019·0x20000). 새 파일은 위 스크립트 하나와 이 문서. 실행 계정은 UAC로 걸러진 관리자 토큰(Medium).

## 0. 확인한 사실

net3e-cases의 사실은 "net3e K1"처럼 가리킨다.

| # | 사실 | 근거 |
|---|---|---|
| K1 | **실제 서비스 키의 모양**: 790개 중 주인 SY 718·BA 72. 가장 흔한 DACL(550개)은 Services 기본 상속 그대로 — `O:SYG:SYD:AI(A;CIID;KR;;;BU)(A;CIID;KA;;;BA)(A;CIID;KA;;;SY)(A;CIIOID;KA;;;CO)(A;CIID;KR;;;AC)(A;CIID;KR;;;S-1-15-3-1024-1065365936-1281604716-3511738428-1654721687-432734479-3232135806-4053264122-3456934681)`. 즉 SCM이 만든 서비스 키에도 **상속 전용 CREATOR OWNER 전체(`CIIOID;KA;;;CO`)**와 AppContainer(AC)·능력 SID 읽기가 들어 있다. 둘째로 흔한 모양(208개)은 상속 없는 같은 꼴. `Services\sumun-collector`는 지금 없음(2) | 실험 ① [확인됨] |
| K2 | **Parameters의 주인**: SY 321·BA 55·TrustedInstaller(`S-1-5-80-956008885-…`) 54·다른 서비스 SID 2. 3개는 일반 사용자가 READ_CONTROL로도 못 연다. Dnscache\Parameters는 자기 서비스 SID에 KA, **다른 서비스 SID에 `CCDCLCSWRPRC`(값 쓰기 DC·하위 키 만들기 LC 포함)**를 준다 — 실제 키에서도 쓰기 권한이 `KW`·`KA`가 아니라 낱글자로 나온다 | 실험 ① [확인됨] |
| K3 | **Security 하위 키**: 790개 중 186개에만 있다(없는 것이 보통 — SCM이 서비스 SD를 바꿀 때 만든다고 봄). 33개는 일반 사용자가 READ_CONTROL로도 못 연다(`EventLog\Security`처럼 이름만 같은 다른 용도의 키도 섞임). 흔한 모양은 서비스 키 기본 상속(133개), SY 전체·BA 읽기·BU 읽기(5개). 주인 SY 152·BA 1 | 실험 ① [확인됨]. "SD를 바꿀 때 만든다"는 [추측] |
| K4 | **일반 사용자의 실효 권한**: Services·EventLog·EventLog\Parameters·Dnscache\Parameters를 `MAXIMUM_ALLOWED`로 열면 받은 권한 0x20019(KR), `KEY_SET_VALUE`는 5, `READ_CONTROL`은 0. 즉 **일반 계정에서 "내가 쓸 수 있나" 시험은 서비스 계정의 답과 다르다**(서비스는 Parameters에 값 쓰기가 있어야 정상이고, 관리자 콘솔이면 전부 열린다) | 실험 ② [확인됨]. 서비스·관리자 쪽 값은 [추측] |
| K5 | **SDDL 글자 왕복(OS 정규형)**: `S-1-5-19`·`s-1-5-19`·`S-1-5-0x13`·`S-1-5-019`·`ls` → 모두 `LS`. `0xF003F` → `KA`, `0X2` → `DC`, `0x20003` → `CCDCRC`, `0x20006` → `KW`. `GA`·`GW`·`FA`·`FW`는 글자 그대로 남는다. 이 PC의 `…-500` → `LA`(기계 상대 별칭), `…-1001`·TrustedInstaller·서비스 SID는 숫자 그대로. GUID 없는 `OA` → 보통 `A`로 바뀜, GUID 있는 `OA`와 조건 `XA`는 그대로. `D:NO_ACCESS_CONTROL`·DACL 없음(`O:BA`)·빈 DACL(`D:P`)은 서로 다르게 남는다. **같은 두 글자가 권한 자리와 SID 자리에서 뜻이 다르다**: `WD`(권한 WRITE_DAC / SID Everyone), `RC`(READ_CONTROL / RESTRICTED CODE S-1-5-12) | 실험 ③ [확인됨] |
| K6 | **실제 키에 붙인 뒤**: `GA` → 저장 `KA`, `GW` → `KW`, `FW` → `DCLCRPRC`(값 쓰기·하위 키 만들기 열림), `DC`만 → 값 쓰기 열림(하위 키는 5). 효력 ACE의 일반 권한(G*)은 붙일 때 키 권한으로 바뀌고, 상속 전용 ACE는 G*를 그대로 둔다(실제 EventLog `(A;CIIO;GA;;;BA)`) | 실험 ④·① [확인됨] |
| K7 | **거부 ACE**: 허용 뒤 거부(`(A;;KA;;;나)(D;;KW;;;나)`)는 **거부가 무시되어** 값 쓰기·하위 키 만들기 모두 열림. 거부 먼저(`(D;;KW;;;나)(A;;KA;;;나)`)는 값 쓰기·하위 키가 5지만 `MAXIMUM_ALLOWED` = 0xf0039 — **KW(0x20006)에 들지 않는 링크 만들기(0x20)·DELETE·WRITE_DAC·WRITE_OWNER는 그대로 받는다** | 실험 ④ [확인됨] |
| K8 | **ACE 종류**: 조건 ACE `(XA;;KA;;;나;(Member_of {SID(WD)}))`는 조건이 참이라 **전체 권한을 준다**(거짓이면 0). GUID 있는 객체 ACE는 보통 열기에서 권한을 주지 않음(5), GUID 없는 것은 보통 ACE가 됨. 상속 전용(`CIIO`) ACE는 그 키 자체에 권한을 주지 않음 | 실험 ④ [확인됨] |
| K9 | **주인의 숨은 권한**: 빈 DACL(`D:P`)이어도 주인은 READ_CONTROL·WRITE_DAC를 받아(0x60000) DACL을 다시 쓸 수 있다(net3c J2와 같음). `(A;;RC;;;OW)`가 있으면 주인도 WRITE_DAC 5 — **1회차에서 주인인 나도 되돌리거나 지울 수 없게 되어 키가 남았다**. `(A;;KA;;;OW)`면 주인 전체. `D:NO_ACCESS_CONTROL`이면 누구나 전체(0xf003f) | 실험 ④ [확인됨] |
| K10 | **CREATOR OWNER 상속**: 부모에 `(A;CIIO;KA;;;CO)`가 있으면 하위 키를 만든 이가 주인·전체 권한을 받고(`O:나 D:(A;;KA;;;나)(A;CIIO;KA;;;CO)`), 상속 전용 CO ACE도 이어진다 — net3e K1의 [추측]을 HKCU에서 확인 | 실험 ④ [확인됨] |
| K11 | **판정과 사용이 다른 키를 볼 수 있음**: Parameters 핸들 h1을 연 뒤 키 이름을 `old`로 바꾸고 같은 이름 새 키에 `(A;;KA;;;WD)`를 붙이면, h1로 읽은 DACL은 옛 것(`(A;;KA;;;나)`), 경로로 다시 연 DACL은 새 것(`…(A;;KA;;;WD)`). h1로 쓴 값은 `old`에 들어가고 새 키에는 없다. 즉 **경로로 판정하고 경로로 다시 열면 판정하지 않은 키를 쓸 수 있고, 같은 핸들로 판정·사용하면 같은 키에 머문다** | 실험 ④ [확인됨]. 이름 바꾸기에 필요한 권한(그 키 쓰기·부모 하위 키 만들기)은 [추측] |
| K12 | `(A;;KW;;;S-1-5-80-0)`(NT SERVICE\ALL SERVICES)은 일반 사용자인 나에게 쓰기를 주지 않았다(5) — **모든 서비스 프로세스만** 해당. 서비스 토큰에는 S-1-5-19 외에도 `S-1-5-80-0`·SU(S-1-5-6)·AU·BU·WD·LOCAL(S-1-2-0) 등이 들어 있다고 안다 — 금지 목록(LS·AU·BU·IU·WD)만 보는 판정은 SU·ALL SERVICES·LA·AC·능력 SID·다른 서비스 SID를 놓친다 | 실험 ④ [확인됨: 일반 사용자 쪽]. 서비스 토큰 그룹은 [추측: MS 문서, 관리자 실측 필요 — net3c C2의 토큰 사실로 확인 가능] |
| K13 | **서비스 개체 보안 설명자(SCM)**: 283개 서비스 중 15개가 SY·BA 아닌 주체에 `DC`(SERVICE_CHANGE_CONFIG)·`WD`·`WO`·`GA`·`GW`·16진 권한 중 하나를 준다(예: DoSvc가 어떤 서비스 SID에 `DCWPRC`). SERVICE_CHANGE_CONFIG가 있으면 레지스트리를 쓰지 않고도 `ChangeServiceConfig`로 실행 파일·계정을 바꿀 수 있다 — net3e R2와 같은 SYSTEM 길 | 실험 ⑥ [확인됨: 글자 셈, 두 글자 단위 정규식이라 상한으로 볼 것]. SYSTEM 길은 [추측: MS 문서] |
| K14 | **지금 코드(NET-3e 병합 상태)**: 서비스 시작 때 `WinEnv::cleanup`(`src/core/svc_win.rs:144`)이 `Record::new(RegStore::service())` → `load()` → 기록된 이름 STOP을 **권한 확인 없이** 한다. `load()`는 믿을 수 없는 값이면 빈 목록으로 **덮어쓴다**(`src/core/trace_record.rs:176`). `serve`는 cleanup이 기록을 넘기지 않았으면 새 `Record`를 만든다(`src/core/svc_win.rs:154`), 그 기록은 앱이 붙을 때 `Record::start`가 늦게 읽는다(`src/core/trace_record.rs:207`). `RegStore`는 읽기·쓰기마다 **경로로 다시 연다**(`src/core/reg_store.rs:32`). 시작 못함 번호는 0x2000_0001~3(`:17`~`:19`). 파이프 서버는 앱 신원을 읽은 뒤 `RevertToSelf`하고 붙인다(`src/core/pipe_server.rs:148`~`:155`·`:407`) — 원천 `start`는 프로세스 토큰으로 돈다 | [확인됨: 코드 읽기] |

## 1. 사례 표

심각도는 net3e-cases와 같은 기준: 치명은 다른 계정·낮은 권한이 SYSTEM을 얻거나 PC 밖에서 기록을 읽는 경우, 높음은 다른 사용자·악성 프로그램·같은 계정 이웃 서비스가 기록을 읽거나 꾸미거나 수집을 멈추는 경우, 중간은 오표시·자원·남는 것, 낮음은 그 밖.

"자동" 열: ○ = 일반 권한 자동 시험으로 재현, △ = 일부만, ✕ = 관리자·실제 서비스 등록·설치가 필요(사용자 실측).

용어: "서비스 SID" = `S-1-5-80-4165368911-2811439426-1839246111-79248109-2647746887`(아래 `svc`). "서비스 키" = `HKLM\SYSTEM\CurrentControlSet\Services\sumun-collector`, "Security" = 그 아래 `Security`, "Parameters" = 그 아래 `Parameters`. "판정" = 보안 설명자를 받아 "쓸 수 있는 주체가 정한 대로인가"를 답하는 일(어떻게 만들지는 작업자가 정함). "자기 시험" = 서비스 자신의 토큰으로 키를 열어 받는 권한을 보는 일. "쓰기 계열" = KEY_SET_VALUE 0x2·KEY_CREATE_SUB_KEY 0x4·KEY_CREATE_LINK 0x20·DELETE 0x10000·WRITE_DAC 0x40000·WRITE_OWNER 0x80000과 이를 포함하는 모든 표기(KA·KW·GA·GW·FA·FW·DC·LC·WP·SD·WD(권한)·WO·16진). "읽기 계열" = 0x1·0x8·0x10·READ_CONTROL 0x20000(KR·KX·GR·GX·CC·SW·RP·RC). "허용 주체" = Parameters는 {SY, BA, svc(값 읽기·쓰기만)}, 서비스 키·Security는 {SY, BA}. "고정 줄" = 붙은 앱이 받는 `start_failed_line`(시작 못함 번호 포함). "가짜 권한 원천" = 자동 시험에서 판정에 넣을 보안 설명자·자기 시험 결과를 돌려주는 시험 자리.

### 1-1. 판정을 속이는 표현(R1·R2의 판정 함수 — 일반 권한 ○)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| F1 | 높음 | **금지 목록의 빈틈**(R1 그대로 + 보강): R1은 "LS·S-1-5-19·NS·AU·BU·IU·WD·CO에 쓰기 0"과 "쓰기 주체 ⊆ {SY, BA, svc}"를 함께 적었다. 금지 목록만 보는 판정은 서비스 토큰이 가진 **SU(S-1-5-6)·ALL SERVICES(S-1-5-80-0)**, 다른 서비스 SID(K2 Dnscache\Parameters처럼), TrustedInstaller, `LA`(기계 Administrator 계정), 이 PC 사람 계정 `S-1-5-21-…-1001`, AC·능력 SID(`S-1-15-3-…`), RC(S-1-5-12)·WR(S-1-5-33)을 놓친다(K12) | Parameters 판정(○): 아래 각각에 쓰기 계열 ACE 하나씩 더한 판 → **거부**: `SU`, `S-1-5-80-0`, `S-1-5-80-3088073201-1464728630-1879813800-1107566885-823218052`(다른 서비스 SID), `S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464`(TrustedInstaller), `LA`, `S-1-5-21-147334141-197386977-3061153695-1001`, `AC`, `S-1-15-3-1024-…`, `RC`, `WR`, `NS`, `LS`, `IU`, `AU`, `BU`, `WD`. svc에 읽기·값 쓰기 밖의 비트(`LC`·`WP`·`SD`·`WD`·`WO`·`KW`·`KA`) → 거부. 긍정 전제: R1의 허용 판 `O:BAG:SYD:PAI(A;;KA;;;SY)(A;;KA;;;BA)(A;;0x20003;;;svc)(A;;KR;;;BU)`과 그 정규형 `…(A;;CCDCRC;;;svc)…` → **허용**. R21 그대로: 위 금지 주체들에 **읽기 계열만** 준 판(`(A;;KR;;;BU)`·`(A;;KR;;;AC)`·`(A;;KR;;;LS)`·`(A;;KR;;;S-1-15-3-1024-…)`·`(A;;CCSWRPRC;;;IU)`) → 허용 | ○ | R1·R21·K2·K12 | NET-3f |
| F2 | 높음 | **권한 글자 표기**: 판정이 `KA`·`KW`·`GA`·`GW`·`0x…`만 쓰기로 알면, OS 정규형이 내놓는 **낱글자**(`DC`=값 쓰기, `LC`=하위 키, `WP`=링크 만들기, `SD`, `WD`, `WO`)와 `FW`·`FA`(파일 권한 이름이지만 키에 붙이면 값 쓰기·하위 키가 열림 — K6)를 놓친다. 실제 키에도 `CCDCLCSWRPRC`처럼 나온다(K2). 16진 대소문자(`0X2`), 일반 권한(G*)이 효력 ACE에 남은 판 | Parameters·서비스 키 판정(○): BU에 각각 `DC`·`LC`·`WP`·`SD`·`WD`·`WO`·`FW`·`FA`·`GW`·`GA`·`KW`·`KA`·`0x2`·`0X2`·`0x4`·`0x20`·`0x10000`·`0x40000`·`0x80000`·`0x20006`·`DCRC`·`CCDCLCSWRPRC` → 모두 거부. 읽기 계열 `KR`·`KX`·`GR`·`GX`·`0x20019`·`CC`·`SW`·`RP`·`RC`·`CCSWRPRC` → 허용(긍정 전제). **같은 보안 설명자의 표기만 다른 판(K5 왕복으로 같아지는 것)은 판정이 같다**: `0xF003F`↔`KA`, `0x20003`↔`CCDCRC`, `0x20006`↔`KW`. 읽기·쓰기 어디에도 없는 비트(0x40·0x80·0x100·SYNCHRONIZE 0x100000·ACCESS_SYSTEM_SECURITY 0x1000000·MAXIMUM_ALLOWED 0x2000000)는 D-F7대로 | ○ | R1·R2·K2·K5·K6 | NET-3f |
| F3 | 중간 | **SID 표기**: 별칭(`LS`)·전체(`S-1-5-19`)·소문자(`s-1-5-19`)·16진 하위 권한(`S-1-5-0x13`)·앞 0(`S-1-5-019`)·소문자 별칭(`ls`)이 OS에서는 같은 SID(K5). 글자 비교로 판정하면 표기 하나가 금지 목록을 빠져나가거나, 반대로 서비스 SID의 다른 표기(`s-1-5-80-4165…`)를 허용 주체로 못 알아봄. 권한 자리와 SID 자리의 같은 글자(`WD`·`RC` — K5)를 섞으면 `(A;;WD;;;BU)`(BU에 WRITE_DAC)를 "Everyone 줄"로, `(A;;KW;;;RC)`를 "읽기 권한 줄"로 잘못 읽음 | 판정(○): `(A;;KA;;;S-1-5-19)`·`(A;;KA;;;s-1-5-19)`·`(A;;KA;;;S-1-5-0x13)`·`(A;;KA;;;S-1-5-019)`·`(A;;KA;;;ls)` → 모두 `(A;;KA;;;LS)`와 같은 판정(거부). `(A;;WD;;;BU)` 거부, `(A;;KW;;;RC)` 거부, `(A;;RC;;;WD)` 허용(긍정 전제 — Everyone 읽기 제어만). `(A;;0x20003;;;s-1-5-80-4165368911-…)` → 정규형 판과 같은 판정(허용 — 긍정 전제) | ○ | R1·K5 | NET-3f |
| F4 | 높음 | **ACE 종류**: 조건 ACE(`XA`)는 조건이 참이면 권한을 준다(K8). 판정이 모르는 ACE 종류를 건너뛰면 `(XA;;KA;;;WD;(Exists WIN://SYSAPPID))`처럼 **조건부 전체 권한**을 못 봄. 객체 ACE(`OA`)·콜백 ACE(`ZA`)·감사·경보 종류가 DACL에 섞인 판. 조건은 주체(이웃 프로세스)의 클레임마다 달라 서비스 자기 시험(F13)으로는 이웃 답을 알 수 없음 | 판정(○): `(XA;;KA;;;WD;(Exists WIN://SYSAPPID))`·`(XA;;KW;;;LS;(Member_of {SID(WD)}))`·`(OA;;KA;00000000-0000-0000-0000-000000000001;;LS)` → 거부(조건·객체 형식과 상관없이 쓰기 계열을 허용 주체 밖에 줌). `(XA;;KR;;;BU;(Exists x))` → 허용(읽기 계열만 — 긍정 전제). 판정이 해석하지 못하는 ACE 종류·망가진 ACL이 오면 거부(통과 0) | ○ | R1·R2·K8 | NET-3f |
| F5 | 높음 | **거부 ACE에 기댐**: 허용 뒤 거부는 효과가 없고(K7), 거부 먼저여도 `D;;KW`는 링크 만들기·DELETE·WRITE_DAC·WRITE_OWNER를 남긴다(K7 — 0xf0039). 거부가 `S-1-5-80-0`·SU처럼 **어떤 LS 프로세스에는 없는 그룹**을 겨누면(예: SCM 밖에서 LOCAL SERVICE로 도는 예약 작업 [추측]) 그 프로세스는 거부를 비켜 감 | 판정(○): `(A;;KA;;;LS)(D;;KW;;;LS)`(허용 뒤 거부) → 거부. `(D;;KW;;;LS)(A;;KA;;;LS)` → 거부(남는 0x20·DELETE·WD·WO). `(D;;KA;;;S-1-5-80-0)(A;;KA;;;LS)` → 거부. D-F3 (가)이면 `(D;;KA;;;LS)(A;;KA;;;LS)`도 거부. 긍정 전제: 허용 판에 **허용 주체 밖을 겨눈 거부**(`(D;;KA;;;AN)`)를 더해도 허용 | ○ | R1·K7 | NET-3f |
| F6 | 높음 | **주인과 OWNER RIGHTS**: 주인은 DACL과 상관없이 DACL을 다시 쓸 수 있다(K9·net3c J2). 주인이 LS·svc·BU·TrustedInstaller·사람 계정이면 R1이 깨짐. `(A;;KA;;;OW)`는 "지금 주인"에게 전체를 주므로 주인 판정과 묶임. 반대로 `(A;;RC;;;OW)`로 주인 권한을 줄였다고 LS 주인을 통과시키면 — 그 주인이 다른 길(SeTakeOwnership 없는 이웃이라도 설치기·업데이트가 OW ACE를 지우는 순간)로 다시 열림. **판정 입력에 주인이 빠진 판**(DACL만 요청해 받은 보안 설명자 — `O:` 없음)을 "주인 문제 없음"으로 보면 우회 | 판정(○): `O:LS…`, `O:S-1-5-19…`, `O:svc…`(K2 AarSvc 꼴 — net3e R1 그대로), `O:BU…`, `O:S-1-5-80-956008885-…`, `O:S-1-5-21-…-1001…` → 거부. `O:LSD:P(A;;KA;;;SY)(A;;RC;;;OW)` → 거부(주인 LS). `O:LSD:P(A;;KA;;;OW)` → 거부. `D:P(A;;KA;;;SY)…`(주인 없음) → 거부. 긍정 전제: `O:SY…`·`O:BA…` + R1 허용 DACL → 허용, `O:BA…(A;;KA;;;OW)` → 허용(주인 BA). 그룹 칸(`G:`)은 판정에 영향 없음 — `O:BAG:LS…` 허용 판 → 허용(긍정 전제, 실제 키는 `G:SY`) | ○ | R1·K9·net3c J2 | NET-3f |
| F7 | 치명 | **NULL DACL·DACL 없음**: `D:NO_ACCESS_CONTROL`이나 DACL 자체가 없는 보안 설명자는 **누구나 전체**(K9 — 0xf003f). ACE 목록을 돌며 "쓰기 ACE가 없음"을 확인하는 판정은 ACE가 0개라서 통과시킨다. 서비스 키에서 일어나면 일반 사용자가 ImagePath를 바꿔 SYSTEM(R2) | 판정(○): Parameters·서비스 키·Security 각각 `O:BAD:NO_ACCESS_CONTROL`, `O:BA`(D 없음), `O:SYG:SYD:AINO_ACCESS_CONTROL` → 거부. 긍정 전제: 빈 DACL `O:SYG:SYD:P`는 NULL DACL과 **다르게** 다룸(쓰기 주체 없음 → 서비스 키·Security 판정은 허용, Parameters는 서비스도 못 써서 기록 쓰기가 실패 — 그 뒤는 net3e R9·R11 ⓑ대로 StartTrace 0) | ○ | R1·R2·K9 | NET-3f |
| F8 | 중간 | **상속 전용 ACE와 CREATOR OWNER**: 상속 전용(`IO`) ACE는 그 키 자체에는 권한을 주지 않지만(K8) 나중에 만든 하위 키에 내려간다(K10). 서비스 키에 `(A;CIIO;KA;;;LS)`가 있으면 나중에 SY·BA가 만드는 Security·Parameters가 **LS 전체를 물려받음**. 한편 SCM이 만든 서비스 키는 거의 다 `(A;CIIOID;KA;;;CO)`를 갖는다(K1 — 550개) — net3e R1은 Parameters에서 이것을 거부 입력으로, R2는 "Services 기본 상속 그대로"를 허용 입력으로 적어 **두 사례의 기대가 CO 상속 전용 ACE에서 엇갈린다** | 판정(○): 서비스 키·Security·Parameters에 `(A;CIIO;KA;;;LS)`·`(A;CIIO;GA;;;BU)`·`(A;OICIIO;GW;;;svc)` → 거부. 서비스 키 판정에 K1의 실제 550개 모양 글자(위 K1 원문) → **허용**(긍정 전제), 208개 모양 글자 → 허용(긍정 전제). Parameters의 `(A;CIIOID;KA;;;CO)`·`(A;CIIO;KA;;;CO)`는 D-F2대로. 상속 전용 G* 글자(`(A;CIIOID;GA;;;SY)`·`(A;CIIOID;GXGR;;;BU)` — K3 실제 Security 모양)는 허용 주체·읽기 계열이면 허용(긍정 전제) | ○ | R1·R2·K1·K3·K10·net3e K1·R3 | NET-3f |
| F9 | 중간 | **무결성 레이블을 완화로 셈**: `(A;;KW;;;BU)S:(ML;;NW;;;HI)`는 Medium 프로세스의 쓰기만 막는다. 같은 계정 이웃 서비스(System 무결성 [추측])·관리자 High 프로세스는 BU 구성원이라 그대로 씀. 레이블은 권한을 **줄 수는 없고** 일부를 막을 뿐 | 판정(○): `O:SYD:P(A;;KA;;;SY)(A;;KW;;;BU)S:(ML;;NW;;;SI)` → 거부(레이블과 상관없이). 긍정 전제: R1 허용 판 + `S:(ML;;NW;;;HI)` → 허용(레이블이 판정을 바꾸지 않음). 판정을 위해 SACL을 읽는 권한(ACCESS_SYSTEM_SECURITY — 특권 필요)을 요구하지 않음: 실제(✕) 서비스 토큰(SeSecurityPrivilege 없음 — net3c C4)으로 판정이 "확인 못 함"이 되지 않음 | ○ / 실제 ✕ | R1·net3c C4 | NET-3f |
| F10 | 중간 | **같은 주체의 ACE가 여러 개**: 권한은 ACE마다 합쳐진다. 주체마다 첫 ACE만 보거나 마지막 ACE로 덮어쓰면 `(A;;KR;;;svc)(A;;LC;;;svc)`의 하위 키 만들기를 놓침. 표기가 다른 같은 SID 둘(`svc` 정규형 + 소문자)로 나눈 판 | 판정(○): `(A;;KR;;;svc)(A;;LC;;;svc)` → 거부. `(A;;KR;;;BU)(A;;DC;;;BU)` → 거부. `(A;;CCDCRC;;;svc)(A;;KR;;;svc)` → 허용(긍정 전제 — 합쳐도 읽기·값 쓰기뿐). `(A;;0x20003;;;svc)(A;;0x4;;;s-1-5-80-4165368911-…)` → 거부 | ○ | R1·K5 | NET-3f |

### 1-2. 무엇을 보나(검사 대상·확인 못 함)

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| F11 | 치명 | **서비스 키·Security 쓰기**(R2 그대로 + 보강): R2는 "svc·LS·S-1-5-19·AU·BU·IU·WD 쓰기 0"을 적었다. 서비스 토큰은 SU·ALL SERVICES·AU·BU·WD 등으로도 권한을 받으므로(K12) 그중 하나에만 쓰기가 있어도 수집기 프로세스가 ImagePath·ObjectName·Security를 바꿀 수 있음. 하위 키 만들기(LC)만 있어도 Security가 **없을 때**(K3 — 없는 것이 보통) 수집기가 Security를 만들어 주인이 됨(K10) | 서비스 키·Security 판정(○): 쓰기 계열을 가진 주체 ⊆ {SY, BA}, 주인 ∈ {SY, BA}. 거부 입력: `(A;CI;KA;;;svc)`(R2 그대로), `(A;;DC;;;SU)`, `(A;;LC;;;S-1-5-80-0)`, `(A;;WP;;;LS)`, `(A;;SD;;;AU)`, `(A;;KW;;;svc)`(값 쓰기 — Parameters와 달리 서비스 키에는 svc 값 쓰기도 거부). 긍정 전제: K1 실제 모양 둘(서비스 키), K3 실제 모양 둘(Security), Dnscache 꼴처럼 svc에 `KR`만 있는 판 → 허용. 실제(✕): R2 "실제" 그대로 + 서비스 토큰으로 서비스 키 `KEY_CREATE_SUB_KEY` 5, Security가 없을 때 `RegCreateKeyEx(Security)` 5 | ○ / 실제 ✕ | R2·K1·K3·K10·K12·B11 | NET-3f(시작 때 확인) + NET-5(ACL) |
| F12 | 중간 | **Security가 없음·보안 설명자를 못 읽음**: Security는 없는 것이 보통(K3 — 790개 중 186개). 없음을 "확인 실패"로 보면 늘 시작 못 함, 반대로 **읽기 거부(5)**를 "없음"과 같이 보면 숨긴 키가 통과. Parameters·서비스 키의 READ_CONTROL이 거부되는 ACL(예: D-R4 (나)로 읽기를 좁히다 svc에 RC를 빠뜨림)이면 판정할 수 없음 | 가짜 권한 원천(○): Security 열기 2(없음) → 그 부분 통과(긍정 전제 — 다른 키가 허용이면 시작 1번). Security·서비스 키·Parameters 보안 설명자 읽기가 5·1018·그 밖 오류 → **판정 실패로 다룸**(D-F8대로 — 추천이면 STOP 0·기록 쓰기 0·StartTrace 0·고정 줄, 이유 번호는 "권한 틀림"과 구별). Parameters 열기 2(키 없음)는 net3e R3·R9 그대로(이유 번호 "읽지 못함" — 권한 판정 번호와 다름). 실제(✕): NET-5가 만든 키를 서비스 토큰이 READ_CONTROL로 열 수 있음(0) | ○ / 실제 ✕ | R2·R9·K3·D-R4 | NET-3f(+ NET-5: 서비스가 읽을 수 있는 ACL) |
| F13 | 높음 | **보안 설명자 해석만 믿음 / 자기 시험만 믿음**: 해석(F1~F10)은 OS 접근 검사와 어긋날 수 있다(조건·모르는 종류·순서·OW·숨은 주인 권한 — K7~K9). 반대로 자기 시험(서비스 토큰으로 `MAXIMUM_ALLOWED` 열기)은 표기와 상관없이 OS 답을 주지만 **서비스 자신**의 답만 준다 — Parameters에서 서비스는 원래 값 쓰기가 있어야 하므로 그 쓰기가 svc ACE 덕인지 LS ACE 덕인지(이웃도 씀) 구별 못 함(R1의 핵심을 못 봄) | D-F1대로. 추천 (다)이면 가짜 권한 원천(○): 해석 "허용" + 자기 시험 받은 권한이 서비스 키·Security에서 쓰기 계열 하나라도 있음(예 0x20006) → 거부. Parameters에서 자기 시험 권한이 0x20019|0x2를 넘음(0x4·0x20·0x10000·0x40000·0x80000 중 하나) → 거부. 해석 "거부" + 자기 시험 깨끗 → 거부. 긍정 전제: 해석 허용 + 서비스 키 0x20019 이하 + Parameters 0x20003 → 시작 1번. 자기 시험으로 연 핸들로 읽기·쓰기 0번(받은 권한만 보고 닫음 — 시험: 가짜가 쓰기 호출 수를 셈). 실제(✕): 서비스로 돌 때 서비스 키 `MAXIMUM_ALLOWED` 받은 권한에 쓰기 계열 0 | △ | R1·R2·K4·K7~K9 | NET-3f |
| F14 | 중간 | **시험 계정과 서비스 계정의 차이**(시험이 거짓으로 통과): 일반 권한 `npm test`에서 HKLM을 자기 시험하면 늘 KR만 받아 "깨끗"(K4) — 판정 코드가 고장 나도 통과. 관리자 콘솔이면 늘 전체를 받아 늘 거부. HKCU 시험 키는 **만든 사람이 주인**이라 WRITE_DAC가 늘 열려(K9) 자기 시험이 늘 거부. 시험이 `(A;;RC;;;OW)`로 주인 권한을 막으면 시험 키를 지울 수 없게 됨(이 검토의 1회차 사고 — K9) | 자동 시험(○): 판정·자기 시험의 결과를 **바꿔 넣을 수 있는 자리**(가짜 권한 원천)로 F1~F13 입력을 넣음 — 실제 HKLM 자기 시험 결과에 기대는 assertion 0. 변이 확인: 자기 시험을 "늘 깨끗"으로 바꾼 판, 해석을 "늘 허용"으로 바꾼 판 각각에서 F7·F11·F13의 거부 assertion이 실패함. HKCU 시험 키를 쓰는 시험은 끝난 뒤 `HKCU\Software`에 시험 앞머리 키 0(net3e R19 그대로), OW 사례를 쓰면 시험 자신에게 DELETE(SD)를 남겨 지울 수 있음(긍정 전제: 지우기 0) | ○ | R19·K4·K9 | NET-3f |
| F15 | 높음 | **판정 시점과 모든 길**: 지금은 시작 정리가 권한 확인 없이 기록을 읽고 STOP하며, 믿을 수 없는 값이면 덮어쓴다(K14). 판정을 원천 시작에만 두면 **시작 정리**에서 이웃이 꾸민 이름으로 남의 세션을 멈춤(net3c C14). 판정을 시작 정리에만 두면 cleanup이 기록을 못 넘긴 경우(`svc_win.rs:154`의 새 Record)·늦은 읽기(`trace_record.rs:207`)가 확인 없이 지나감 | 가짜 권한 원천 + 가짜 저장소 + 가짜 제어기(○): 권한 "틀림"일 때 ⓐ 서비스 시작 정리 ⓑ 시작 정리가 읽지 못했던 판의 첫 앱 연결 ⓒ 둘째·셋째 앱 연결 ⓓ cleanup 없이 serve가 만든 기록 — **모든 길에서 STOP 0번, 저장소 쓰기 0번(D-R1 덮어쓰기 포함), StartTrace 0번**, 붙은 앱이 고정 줄을 2초 안에 받음, 서비스 RUNNING(D-F5 (가)일 때). 판정은 net3c의 확인(C2~C5) **뒤**, 기록 읽기 **앞**에 1번 이상(호출 차례 기록으로 확인). 긍정 전제: 권한 "허용"이면 net3e 흐름 그대로(기록된 이름 STOP 1번, 시작 1번). 확인 실패(net3c C2)면 권한 판정 호출도 0번(C25 그대로) | ○(가짜) / 실제 ✕ | R1·R2·R9·R15·C14·C25·K14 | NET-3f |
| F16 | 중간 | **다시 확인과 회복**: 시작 때 한 번만 보면 ⓐ 틀린 ACL을 관리자가 고쳐도 서비스를 다시 띄울 때까지 영영 시작 못 함 ⓑ 시작 때 맞았던 키를 업데이트·손 편집이 나중에 넓혀도 계속 씀 | D-F4대로. 추천 (가)이면 가짜(○): 첫 연결 "틀림"(StartTrace 0) → 권한을 "허용"으로 바꾼 뒤 다음 연결 → 정리·시작 1번(긍정 전제). 첫 연결 "허용"(시작 1번) → 끊기 → "틀림"으로 바꾼 뒤 다음 연결 → StartTrace 0, 고정 줄. 판정 호출 수 ≤ 시작 시도 수 + 1(서비스 시작) — 앱 붙기·떨어지기 200번(net3e R12 폭주)에서도 판정 한 번 100ms 안 | ○ | R9·R12·K14 | NET-3f |
| F17 | 중간 | **판정한 키와 쓰는 키가 다름**(TOCTOU): 지금 저장소는 읽기·쓰기마다 경로로 다시 연다(K14). 판정 뒤 Parameters가 지워지고 다시 만들어지거나, 이름이 바뀌고 같은 이름 새 키가 생기면(K11) 판정하지 않은 키를 읽고 씀. 링크 키(net3e R4)를 `REG_OPTION_OPEN_LINK`로 판정하고 따라가며 읽으면 다른 키의 ACL을 본 셈. 이 일을 하려면 Parameters·서비스 키 쓰기가 필요하므로 F1·F11이 맞으면 SY·BA만 가능 — 관리자 실수·업데이트 중간에 일어남 | HKCU 시험 키(○ — 이름 바꾸기는 일반 권한으로 됨, K11): 판정 "허용" 뒤 시험 키를 `old`로 바꾸고 같은 이름 새 키에 `(A;;KA;;;WD)` → 그 뒤 기록 쓰기가 새 키에 들어간 값 0(새 키의 기록 값 없음) **또는** 쓰기 전에 다시 판정해 StartTrace 0·고정 줄. 판정 대상이 링크 키 자체가 아니라 실제로 읽는 키(링크 따라간 뒤)임 — HKCU 안 링크 키(net3e K9 — 같은 하이브는 따라감)로 대상 키에 `(A;;KA;;;WD)`, 링크 키 자체는 깨끗한 판 → 거부. 긍정 전제: 바꾸지 않은 판에서 쓰기는 판정한 키에 들어감 | ○ | R4·K11·K14·net3e K9 | NET-3f |
| F18 | 낮음 | **흉내 낸 스레드에서 판정**: 자기 시험을 앱 신원 확인 중(흉내 낸 스레드)에 하면 앱 사용자의 권한을 보거나 식별 수준 토큰이라 실패(1346)함. 지금은 붙이기 전에 되돌린다(K14) — 나중에 판정을 연결 처리로 옮길 때 깨질 수 있는 회귀 | 가짜(○): 판정·자기 시험이 받는 토큰 = 프로세스 토큰(가짜 권한 원천에 "흉내 중" 표시를 넣은 판 → 판정 호출 0 또는 거부, 허용 0). 실제(✕): 일반 사용자 앱이 붙은 상태에서 판정 결과가 앱 없이 본 결과와 같음 | △ | B24·K14 | NET-3f |

### 1-3. 시험 길·표시

| # | 심각도 | 공격·우회 | 기대(판정 기준) | 자동 | 관련 | 배정 |
|---|---|---|---|---|---|---|
| F19 | 높음 | **판정을 건너뛰거나 바꾸는 시험 길이 릴리스에 남음**(net3e R17의 판정판): 시험용으로 넣은 "보안 설명자 글자 주입"·"판정 끄기"·"HKCU 시험 키 고르기"가 인자·환경 변수·ServiceMain 인자·파일로 릴리스에서 켜지면, 판정을 끈 채 이웃이 쓴 기록으로 STOP | 릴리스 실행 파일 글자(○): 시험 키 앞머리·판정 끄기·시험 SDDL 주입에 쓰는 글자(작업자가 정한 것) 0. 긍정 전제: 판정에 쓰는 OS 호출 이름(작업자가 고른 것 — 예 `RegGetKeySecurity`·`GetSecurityInfo`·`ConvertSecurityDescriptorToStringSecurityDescriptorW` 중)과 `Services\sumun-collector` 글자 ≥1. 환경 변수 `SUMUN_*`·ServiceMain 인자를 준 판도 판정 결과 같음(net3c C3 방식 — 가짜). 디버그 `--etw`(메모리 기록 — D-R3 (가))는 HKLM 키 판정 호출 0(디버그가 HKLM 판정 실패로 시작 못 하지 않음 — 긍정 전제: 디버그 시작 1번) | ○ | R17·C20·C3·M16 | NET-3f |
| F20 | 낮음 | **이유가 섞임**: 권한 틀림을 "읽지 못함"(0x2000_0001)·"기록 못 씀"(0x2000_0002)·"상한"(0x2000_0003)과 같은 번호로 보내면 사용자가 원인을 못 찾고, Win32 오류 번호와 겹치면 앱이 다른 고장으로 보임 | 가짜(○): 권한 틀림·확인 못 함(F12) 각각 고정 줄의 번호가 서로 다르고, 0x2000_0001~3과 다르며, 고객 비트(0x2000_0000)가 있음. 고정 줄에 보안 설명자 글자·SID 0(줄 길이 상한 — 지금 고정 줄과 같은 꼴). 긍정 전제: 허용 판에서 이 번호들 0번 | ○ | B21·K14 | NET-3f |
| F21 | 치명 | **서비스 개체 보안 설명자(SCM)**(새 사례): 레지스트리 키가 R2·F11대로여도 SCM의 서비스 SD가 svc·LS·SU·IU·AU에 SERVICE_CHANGE_CONFIG(`DC`)·WRITE_DAC·WRITE_OWNER·전체를 주면, 수집기 프로세스(또는 이웃)가 `ChangeServiceConfig`로 실행 파일·계정을 바꿔 SYSTEM으로 감 — 레지스트리를 쓰지 않으므로 NET-3f의 키 판정이 못 봄. 이 PC에도 SY·BA 밖에 이런 권한을 준 서비스가 있다(K13). net3c D-C2는 CR(사용자 정의 제어)만 다룸 | D-F6대로. 실제(✕, NET-5): `sc sdshow sumun-collector`의 DACL에서 SY·BA 밖 주체에 `DC`·`WD`·`WO`·`SD`·`GA`·`GW`·이들을 포함하는 16진 0, 서비스 토큰으로 `OpenService(SERVICE_CHANGE_CONFIG)` 5. D-F6 (나)·(다)이면 서비스 SD 판정 함수(○): 위 거부 입력과 긍정 전제(`D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;IU)` 꼴 허용 — 단 D-C2 (가)면 IU의 CR 없음) | ✕ (판정 ○) | R2·D-C2·K13·B11 | NET-5 (+ D-F6) |
| F22 | 낮음 | **크기·망가진 보안 설명자**: 실제 키의 보안 설명자는 OS가 주므로 크지 않지만, 가짜 원천·시험 입력이나 버퍼 크기 질문 → 읽기 사이에 ACL이 커지면(122 ERROR_INSUFFICIENT_BUFFER 반복 — net3e K11의 234와 같은 꼴) 판정이 멈추거나 패닉 | 판정(○): ACE 1,000개(약 40KiB) 판 → 100ms 안, 패닉 0, 결과는 다른 판과 같은 규칙. 글자로 해석되지 않는 SDDL·잘린 바이너리 → 거부(패닉 0). 크기 질문 뒤 커짐(가짜가 122를 돌려줌) → 정한 횟수 뒤 "확인 못 함"(F12) — 끝없는 다시 시도 0 | ○ | net3e R8·K11 | NET-3f |

사례 수: 치명 3(F7·F11·F21) / 높음 8(F1·F2·F4·F5·F6·F13·F15·F19) / 중간 8(F3·F8·F9·F10·F12·F14·F16·F17) / 낮음 3(F18·F20·F22). 합 22.

- 이전 사례와의 관계
  - R1 → F1(그대로 + 금지 목록 보강)·F2·F3·F4·F5·F6·F7·F8·F9·F10(판정을 속이는 표현). R2 → F11(그대로 + 보강)·F7·F8. R21 → F1·F2의 긍정 전제(그대로).
  - net3e R1의 "CO(상속 포함) 쓰기 0"과 R2의 "Services 기본 상속 그대로 허용"이 실제 서비스 키 모양(K1)에서 엇갈림 → F8·D-F2(O93: 계획 단계에서 보안 사례 기대를 바꾸는 셈이니 결정 항목에 올리기를 권함).
  - net3e R4(링크 키)·R9(읽지 못함)·R12(폭주)·R17(시험 길)·R19(시험 키 남김) → F17·F12·F16·F19·F14에서 판정 쪽으로 이어 씀.
  - 새 사례: F5(거부 ACE), F13(해석과 자기 시험), F14(시험 계정 차이), F15(모든 길), F16(다시 확인), F17(TOCTOU), F18(흉내 스레드), F20(이유 번호), F21(SCM 서비스 SD), F22(크기).

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유(쉽게) |
|---|---|---|---|---|
| D-F1 | 권한을 **어떻게** 확인하나(F13) | (가) 보안 설명자를 읽어 해석만(누가 무엇을 받는지 표로) / (나) 서비스 자신이 `MAXIMUM_ALLOWED`로 열어 받은 권한만 / (다) 둘 다 하고 하나라도 틀리면 거부 | (다) | 웹으로 치면 (가)는 "권한 설정 파일을 읽어 보는 것", (나)는 "내 계정으로 실제로 요청해 보는 것"입니다. (가)만 하면 OS가 다르게 해석하는 특이한 글자(조건·순서·주인 숨은 권한 — K7~K9)를 놓칠 수 있고, (나)만 하면 **남(이웃 서비스)**이 쓸 수 있는지는 모릅니다 — Parameters는 서비스가 원래 쓸 수 있어야 해서, 그게 우리 전용 허가인지 "LOCAL SERVICE 모두" 허가인지 구별이 안 됩니다. 둘 다 싸고(키 셋, 시작 때) 서로의 빈틈을 메웁니다 |
| D-F2 | 상속 전용 CREATOR OWNER ACE(`CIIO…;KA;;;CO`)를 어떻게 보나(F8) | (가) 서비스 키·Security는 허용(SCM 기본 모양 — K1), Parameters는 net3e R1대로 거부(설치기가 상속을 끊고 만듦) / (나) 셋 다 허용(하위 키를 만들 수 있는 주체가 SY·BA뿐이면 해 없음) / (다) 셋 다 거부 | (가) | (다)는 SCM이 만든 서비스 키를 늘 거부해 설치기가 서비스 키 ACL까지 바꿔야 합니다(일이 늘고 틀릴 곳이 늘어남). (나)도 위험은 작지만, Parameters는 우리가 처음부터 만드는 키라 깨끗한 모양을 요구하는 비용이 없고, 나중에 누가 Parameters 아래에 하위 키를 만들어도 그 주인이 전체 권한을 얻는 길(K10)을 아예 닫습니다. net3e R1·R2의 기대가 엇갈린 것을 이 선택으로 정리합니다 |
| D-F3 | 거부 ACE를 "막아 준 것"으로 쳐 주나(F5) | (가) 쳐 주지 않음 — 허용 주체 밖에 쓰기를 주는 허용 ACE가 하나라도 있으면 거부 / (나) OS 순서대로 계산해 실제로 막히면 통과 | (가) | 거부는 순서가 틀리면 무시되고(K7), 일부 비트만 막으며(KW는 링크·삭제·DACL 바꾸기를 남김), 그 그룹이 없는 프로세스는 비켜 갑니다. 우리 키는 설치기가 만들므로 "거부로 막은 복잡한 모양"을 쓸 이유가 없습니다 — 단순한 모양만 통과시키는 편이 판정 코드도 짧고 안전합니다 |
| D-F4 | **언제** 다시 확인하나(F16) | (가) 서비스 시작 때 + 세션을 새로 시작할 때마다(앱이 붙을 때) / (나) 서비스 시작 때 한 번만 | (가) | net3e R9(읽지 못함)도 "다음 앱 연결에서 다시"로 회복합니다 — 권한도 같게 하면 관리자가 고친 뒤 서비스를 다시 띄울 필요가 없습니다. 확인은 키 셋의 보안 설명자 읽기라 가볍고, 세션 시작은 앱이 붙을 때만이라 횟수도 적습니다 |
| D-F5 | 틀렸을 때 서비스 상태(F15) | (가) 목적 나무 문장대로 — 서비스는 RUNNING, 앱이 붙으면 고정 줄(시작 못함 번호)만, ETW 세션 0 / (나) 서비스 키·Security(SYSTEM 길)가 틀리면 net3c D-C9처럼 STOPPED + 1066 + 번호 | (가) | 수집기가 다루는 가장 위험한 바깥 입력은 ETW 이벤트 해석인데(B11), 세션을 안 열면 그 입력이 없습니다. 앱에 "왜 안 되는지"가 바로 보이고, 목적 나무가 이미 "기록 못 씀과 같이"로 정했습니다. 다만 (나)가 더 강한 것은 맞으므로, 관리자 실측에서 파이프 쪽 입력이 커지면 다시 볼 일로 보고서에 적기를 권합니다 |
| D-F6 | SCM 서비스 보안 설명자(F21)를 누가 확인하나 | (가) NET-5만(설치 때 SD를 정하고 실측으로 확인) / (나) NET-3f에서 서비스가 스스로도 확인(SCM에 자기 SD를 물음) / (다) 새 작은 단위(NET-5 뒤)로 스스로 확인 | (다) | 키 확인(D-R5)과 같은 "두 겹" 이유로 스스로 확인하는 편이 낫지만, SCM에 묻는 새 OS 호출과 서비스 권한 표(레지스트리 권한과 글자 뜻이 다름 — `DC`가 여기서는 CHANGE_CONFIG)가 따로라 NET-3f를 키웁니다. NET-5가 SD를 정한 뒤에 그 SD를 기대값으로 판정을 만드는 편이 순서상 맞습니다. 사례 재배정이므로 NET 보고서 결정 항목에 올립니다(O28) |
| D-F7 | 읽기·쓰기 어디에도 없는 권한 비트(0x40·0x80·0x100·SYNCHRONIZE·ACCESS_SYSTEM_SECURITY·MAXIMUM_ALLOWED)를 허용 주체 밖에 준 ACE(F2) | (가) 쓰기로 봄(거부) / (나) 무시 | (가) | 키에서 뜻이 없는 비트라 실제 피해는 거의 없겠지만 [추측], "모르는 것은 거부"가 판정을 단순하고 안전하게 합니다. 우리 키는 설치기가 만들므로 이런 비트가 들어갈 일이 없어 거짓 거부의 비용도 없습니다 |
| D-F8 | 보안 설명자를 **못 읽을 때**(F12 — 5·1018·122 반복) | (가) 틀림과 같이 세션 시작 안 함(이유 번호는 따로) / (나) 확인을 건너뛰고 시작 | (가) | 확인할 수 없는 것을 통과시키면 "읽기를 막아 두기"가 곧 확인 끄기가 됩니다. Security가 **없는 것**(2)은 보통이라 통과입니다(K3) — 없음과 못 읽음을 구별하는 것이 핵심입니다 |
| D-F9 | TrustedInstaller(`S-1-5-80-956008885-…`)를 주인·쓰기 주체로 허용하나(F1·F6) | (가) 허용 안 함 — SY·BA(+ Parameters의 svc 값 쓰기)만 / (나) SY와 같은 급으로 허용 | (가) | 이 PC에서 TrustedInstaller가 주인인 Parameters가 54개 있지만(K2) 모두 Windows 자체 서비스입니다. 우리 설치기는 TrustedInstaller로 돌지 않으니 그 SID가 나타날 일이 없고, 허용 목록은 짧을수록 좋습니다 |

## 3. 배정 요약

- NET-3f: F1~F20, F22. R1(판정·시작 때 확인)·R2(시작 때 확인)·R21(판정의 긍정 전제)은 그대로 이 단위.
- 걸치는 것
  - NET-5(설치): F11·F12의 실제 ACL(서비스가 세 키의 보안 설명자를 READ_CONTROL로 읽을 수 있고, Parameters는 D-F2 (가)면 상속을 끊고 만듦), F21(서비스 SD — D-F6), F17의 "업데이트 중 키 다시 만들기" 순서.
  - 관리자 실측(서비스 등록 뒤): F9·F11·F12·F13·F15·F18의 "실제" 부분, 서비스 토큰 그룹 목록(K12 [추측] 확인 — net3c C2의 토큰 사실 읽기로 가능).
- 사례 재배정: F21을 NET-5(또는 D-F6 (다)의 새 단위)로 — NET 보고서 결정 항목에 올리기를 권함(O28). net3e R1·R2의 CO 상속 기대 정리(D-F2)도 결정 항목에(O93).
- 새 공격면 판단(O59·O92 참고용): NET-3f는 새 바깥 연결·새 사용자 확인 창은 만들지 않는다. 새 입력은 "OS가 준 세 키의 보안 설명자"와 (D-F1 (나)·(다)면) "자기 시험 받은 권한"이다.

### 일반 권한으로 자동 판정할 수 있는 것

- 전부 ○: F1~F8, F10(판정 함수에 SDDL 글자 — K1·K3의 실제 글자를 긍정 전제로), F14(가짜 권한 원천·변이 확인·HKCU 시험 키 정리), F15·F16·F20(가짜 권한 원천 + 가짜 저장소 + 가짜 제어기), F17(HKCU 시험 키 이름 바꾸기·링크 키 — 일반 권한으로 됨, K11·net3e K9), F19(릴리스 바이트·환경 변수 판), F22.
- 판정·가짜로 ○, 실제는 ✕: F9, F11, F12, F13(가짜 받은 권한), F18.
- ✕만(판정 함수는 D-F6에 따라 ○): F21.
- "없음"을 보는 검사의 긍정 전제: F1 R1 허용 판·정규형 판·읽기만 준 판 허용(R21), F2 읽기 계열 허용, F3 `(A;;RC;;;WD)`·소문자 svc 판 허용, F4 조건 읽기 ACE 허용, F5 무관한 거부 ACE 허용, F6 `O:SY`·`O:BA`·`G:LS` 허용, F7 빈 DACL은 NULL과 구별, F8 K1·K3 실제 모양 허용, F9 레이블 있어도 허용 판 허용, F10 합쳐도 읽기·값 쓰기뿐인 판 허용, F11 실제 서비스 키·Security 모양 허용, F12 Security 없음 통과, F13 깨끗한 받은 권한이면 시작 1번, F14 시험 키 지워짐, F15 허용이면 STOP·시작 1번, F16 고친 뒤 시작 1번, F17 바꾸지 않은 판은 판정한 키에 씀, F19 판정 OS 호출 글자 ≥1·디버그 시작 1번, F20 허용이면 새 번호 0번, F22 큰 판도 같은 규칙.

## 4. 한계

- 관리자·LOCAL SERVICE·실제 서비스로는 실험하지 않았다. 다음은 [추측]이며 관리자 실측이 필요하다.
  - 서비스 토큰의 그룹 목록(SU·ALL SERVICES·AU·BU·WD·LOCAL 등 — K12)과 무결성 수준(System으로 앎 — F9).
  - 서비스 토큰이 서비스 키·Security·Parameters를 READ_CONTROL로 읽을 수 있는지(F12) — BU 읽기 상속이면 된다고 보지만, 서비스 토큰에 BU가 있는지 확인하지 않았다.
  - SCM이 `CreateService` 때 Security 하위 키를 만드는지(K3 — 186/790만 있음), 서비스 키 주인이 SY가 되는지(K1의 718개가 그 근거).
  - 레지스트리를 바꾼 ImagePath·ObjectName이 언제 효력을 갖는지(다음 시작 또는 재부팅) — R2·F11의 피해 시점.
  - SCM 서비스 SD의 SERVICE_CHANGE_CONFIG로 계정을 LocalSystem으로 바꿀 수 있는지(F21 — MS 문서 기준 [추측]).
- K13의 셈은 두 글자 단위 정규식이라 상한이다(TrustedInstaller처럼 사실상 SYSTEM급 주체도 셈).
- 객체 ACE(GUID 있음)를 "보통 열기에서 무시"로 본 것(K8)은 `RegOpenKeyEx`의 결과다. `AccessCheckByType` 계열은 보지 않았다.
- 이름 바꾸기 TOCTOU(K11)는 HKCU에서 주인인 내가 한 것이다. HKLM에서 같은 일을 하려면 어떤 권한이 필요한지는 확인하지 않았다(F1·F11이 맞으면 SY·BA만이라고 봄).
- 이 PC는 도메인에 들지 않았다. 도메인 PC에서는 도메인 상대 별칭(`DA`·`DU`·`DG` 등)이 정규형에 나온다 — 허용 주체에 없으니 거부되는 쪽이지만 보지 않았다.
- 32비트·WOW64 반사, `CurrentControlSet` 링크 자체(커널이 만든 휘발성 링크)는 보지 않았다.
- **남은 키**: 1회차의 방법 결함으로 `HKCU\Software\sumun-net3f-review-df09b4e6\c13`(빈 키)이 남아 있다. 관리자 소유권 가져오기가 필요하다(머리 참고). 작업자는 이것을 "사용자 확인 대기"에 올려야 한다.
- 실험 스크립트는 커밋하지 않았다. 실측 근거로 인용하려면 작업자가 `[NET-3f] 실측` 커밋으로 남겨야 한다(O55). 스크립트는 1회차 뒤 고쳤다(OW 사례에 SD 추가, ④-이름 바꾸기·⑥ 추가) — 1회차 판은 남아 있지 않다(O76: 고친 내용은 위 "실행 3번"·"방법 결함"에 적음).
