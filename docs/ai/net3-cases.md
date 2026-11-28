# [NET-3] 보안 사례 — 수집기 파이프 서버·재생 모드·인자·클라이언트 수명·원천 시작/멈춤

- 출처: 2026-11-28, 별도 컨텍스트 보안 검토 에이전트(O10·O59 — NET-3은 새 입력 경로(이름 있는 파이프)를 만들어 사례를 새로 받음). 아래 본문은 검토자 응답 그대로(사례 수 줄만 검토자 정정대로 고침).
  - 읽은 것: `docs/ai/purpose-tree.md`(NET 줄), `docs/ai/net-cases.md`, `test/net/NET-T.test.ts`, `src/core/netconn.rs`(앞부분), `src/core/single.rs`, `Cargo.toml`.
  - 읽지 않은 것: progress.md, docs/for-me/, method-feedback.md, 다른 `*-cases.md`, 커밋 본문.
- 검토자는 해결안을 정하지 않는다. "기대"에는 관찰할 수 있는 결과만 적었다. 결정 표에만 추천.
- 실험 스크립트(일반 권한, PC 설정 바꾸지 않음): `scripts/probe/net3-review/net3-pipe-probe.ps1`(`[NET-3] 실측` 커밋으로 남김 — O55).
  - 하는 일: 임시 파이프 `\\.\pipe\sumun-net3-review-<무작위>-<사례>`를 만들고 열어 본다. 끝에 핸들을 모두 닫고 남은 파이프 수를 센다(결과 0). 현재 사용자 SID는 `OWN`, 로그온 세션 SID는 `LOGON_SID`로 바꿔 출력한다.
  - 실행: `powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3-review\net3-pipe-probe.ps1`
  - 1회차 결함: 2번(공격자 duplex, 서비스 outbound)과 3번(첫째 outbound, 둘째 duplex)이 열기 방식이 달라 오류 5 — 권한이 아니라 방식 불일치일 수 있어 2c(같은 방식)를 더하고 3번 둘째 인스턴스도 같은 방식으로 고쳐 다시 잼(스크립트 안 주석 "run 1"). 1회차에서 로그온 SID 값이 그대로 출력됐다 — 2회차부터 가림, 이 문서에 옮기지 않음.
  - 2회차 출력(요지, 원문 줄 그대로):
    ```
    1.default_sd(DACL+label; own SID shown as OWN) = D:(A;;FA;;;OWN)(A;;FA;;;SY)(A;;0x1200a9;;;LOGON_SID)
    2.service_with_FIRST_err = 5            (공격자 duplex·서비스 outbound — 방식 다름)
    2.service_without_FIRST_err = 5
    2c.attacker_outbound_create_err = 0
    2c.service_FIRST_ok = False / 2c.service_FIRST_err = 5
    2c.service_noFIRST_ok = True
    2c.service_instance_sd = D:(A;;FA;;;WD)   ← 서비스가 요청한 SD(D:P(A;;GA;;;SY)(A;;GR;;;BU))가 아니라 공격자의 SD
    2c.client1 open_err = 0 / 2c.client2 open_err = 0 / 2c.client3 open_err = 231
    2c.attacker_instance_clientPid(>0 = connected) = <내 PID>   2c.service_instance_clientPid = <내 PID>
    2b.service_when_attacker_max1_ok = False / 2b.err = 231
    3a.(D:P(A;;GR;;;WD))   second_instance_by_non_admin_ok = False, err 5
    3b.(D:P(A;;GRGW;;;WD)) second_instance_by_non_admin_ok = True,  err 0
    3c.(D:P(A;;GA;;;SY)(A;;GR;;;BU)) second_instance_by_non_admin_ok = False, err 5
    4.lowercase_name_FIRST_ok(false=same pipe) = False / 4.err = 5
    4.backslash_in_name_ok = True
    5a.low_client_r ok (sd=기본) = True      5a.low_client_rw = False err 5
    5b.low_client_r ok (sd=D:(A;;GA;;;WD)) = True   5b.low_client_rw = False err 5
    5c.low_client_r/rw (D:(A;;GA;;;WD)S:(ML;;NWNRNX;;;ME)) = False err 5    5c.medium_client_r ok(premise) = True
    5d.low_client_r/rw (D:(A;;GA;;;WD)S:(ML;;NW;;;LW)) = True
    6.outbound_pipe_client_rw_ok = False / 6.err = 5     6.outbound_pipe_client_r_ok(premise) = True
    7a.smb_127.0.0.1 open ok (rejectRemote=0) = True (9ms)   clientPid_seen_by_server(own pid=…) = 65279   serverPid_seen_by_client = -1
    7a.smb_localhost open ok (rejectRemote=0) = True (6ms)   clientPid_seen_by_server = 65279   serverPid_seen_by_client = -1
    7b.smb_127.0.0.1 / smb_localhost open ok (rejectRemote=8) = False, err 5
    8.blocking_write_to_non_reading_client(2s) = written=4096 of 1048576 finished=False lastErr=0
    9.second_client_when_only_instance_busy_err(231=PIPE_BUSY) = 231
    9.client_to_nonexistent_name_err(2=FILE_NOT_FOUND) = 2
    cleanup.remaining_review_pipes = 0
    ```
  - 5번 "Low" 열기는 별도 프로세스 없이 내 토큰을 복사해 무결성만 Low(S-1-16-4096)로 바꾸고 그 토큰으로 흉내 낸 스레드에서 열었다(판정 규칙은 같음 [추측: MS 문서 "Mandatory Integrity Control"]). AppContainer는 시험하지 않음(프로필 만들기가 레지스트리를 바꿈).

## 0. 확인한 사실

| # | 사실 | 근거 |
|---|---|---|
| G1 | 일반 사용자 프로세스가 보안 속성 없이(NULL) 만든 파이프의 기본 DACL: 만든 사용자 FA, SYSTEM FA, **로그온 세션 SID 읽기(0x1200a9)**. Everyone·익명 ACE 없음, 무결성 표지 없음. **net-cases F14("Everyone·익명 읽기")는 이 PC의 일반 프로세스에는 맞지 않는다.** LOCAL SERVICE 서비스가 만들면 일반 사용자 앱이 아예 못 열 수 있다 | 실험 1 [확인됨]. LOCAL SERVICE의 경우는 [추측: 토큰 기본 DACL] |
| G2 | `FILE_FLAG_FIRST_PIPE_INSTANCE`는 이름이 이미 있으면 오류 5로 실패. 대소문자만 바꿔도 같은 파이프. 이름 안에 `\`를 넣을 수 있다 | 실험 2·2c·4 [확인됨] |
| G3 | **선점된 이름에 서비스가 FIRST 없이 인스턴스를 더하면 성공하는데, 서비스 인스턴스의 SD는 공격자의 첫 인스턴스 SD(`D:(A;;FA;;;WD)`)가 된다.** 두 인스턴스 모두 클라이언트를 받았다. 열기 방식(outbound·duplex)이 다르면 오류 5 | 실험 2·2c [확인됨]. N2의 모양이 실제로 일어남 |
| G4 | 공격자가 첫 인스턴스를 `nMaxInstances=1`로 만들면 서비스는 인스턴스를 더하지 못한다(231 PIPE_BUSY) | 실험 2b [확인됨] |
| G5 | 이미 있는 파이프에 인스턴스를 더하는 권한은 DACL GR만으로는 안 생기고 GR+GW에서 생긴다(FILE_CREATE_PIPE_INSTANCE = FILE_APPEND_DATA가 GENERIC_WRITE에 포함). 주인이라도 DACL에 없으면 거부 | 실험 3a·3b·3c [확인됨](같은 사용자), 비트 대응은 [추측: MS 문서] |
| G6 | **무결성 표지가 없으면 Low 무결성 클라이언트가 읽기 전용 열기에 성공한다.** 읽기+쓰기만 막힌다(암묵 Medium No-Write-Up). 표지 `S:(ML;;NWNRNX;;;ME)`면 Low 읽기도 거부, 같은 계정 Medium은 열림 | 실험 5a~5d [확인됨]. N5의 시험은 **읽기 전용 열기**로 해야 의미가 있다 |
| G7 | outbound 파이프는 클라이언트의 읽기+쓰기 열기를 오류 5로 거부하고 읽기 열기는 허용 | 실험 6 [확인됨] |
| G8 | 같은 PC에서 SMB 경로(`\\127.0.0.1\pipe\…`, `\\localhost\pipe\…`) 열기는 보통 성공(10ms 안). `PIPE_REJECT_REMOTE_CLIENTS`를 둔 인스턴스는 오류 5로 거부 | 실험 7a·7b [확인됨] |
| G9 | **SMB로 붙은 클라이언트에 `GetNamedPipeClientProcessId`가 주는 값은 65279(0xFEFF) — 실제 PID가 아니다.** 클라이언트 쪽 `GetNamedPipeServerProcessId`는 실패 | 실험 7a [확인됨] |
| G10 | 동기 `WriteFile`은 읽지 않는 클라이언트에 버퍼(4KiB)만큼 쓰고 막힌다(2초 동안 4,096B). 한 스레드가 모든 클라이언트에 차례로 쓰면 느린 클라이언트 하나가 모두를 멈춘다 | 실험 8 [확인됨] |
| G11 | 인스턴스가 모두 연결 중이면 새 클라이언트는 231(PIPE_BUSY), 인스턴스가 하나도 없으면 2(FILE_NOT_FOUND) — 2가 나오는 순간 그 이름은 풀려 있어 누구나 첫 인스턴스를 만들 수 있다 | 실험 9 [확인됨] |
| G12 | Rust `BufRead::lines()`는 UTF-8이 아닌 줄에서 `Err(InvalidData)` — `?`로 받으면 따라 읽기가 끝난다. EOF에서 줄바꿈 없는 끝 조각도 한 줄로 준다. Windows `File::open` 기본 공유 모드는 읽기·쓰기·삭제 공유 | [추측: Rust std 문서] |
| G13 | `RawEvent::from_json_line`은 `deny_unknown_fields`, data 값은 글자만. NET-T `replay()`는 `appendFileSync`로 여러 줄을 한 번에 덧붙이고 수집기를 `taskkill /F`로 끝낸다 | `src/core/netconn.rs`, `test/net/NET-T.test.ts` [확인됨] |
| G14 | NET-3 줄의 배정 N2~N6·N8~N10·N19·N20·N23·N39 중 N19·N20·N23과 N3의 줄 거르기는 실제 서비스·ETW가 있어야 관찰할 수 있다 | `docs/ai/purpose-tree.md:97` [확인됨] |

## 1. 사례 표

심각도 기준은 net-cases와 같다. "자동" 열: ○ = 일반 권한 자동 테스트로 재현 가능, △ = 일부만, ✕ = 다른 계정·관리자·설치 필요(사용자 실측).

### 1-1. 파이프 이름·인스턴스·보안 설명자

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 |
|---|---|---|---|---|---|
| M1 | 높음 | **시작 때 이름 선점 → 대체 경로로 공격자 SD 물려받음**: 첫 인스턴스 만들기가 실패했을 때 "FIRST 없이 다시 만들기"나 "인스턴스 추가"로 넘어가면 성공하고, 그 인스턴스는 공격자 SD를 갖고(G3), 클라이언트 일부는 공격자 인스턴스로 간다 | 시험 쪽 선점 서버가 이름을 쥔 상태에서 디버그 수집기 `--replay=<f> --pipe=<같은 이름>`을 띄우고 5초 뒤 클라이언트 5번 연결 → **5번 모두 선점 서버가 받음**, 재생 줄 표식을 받은 클라이언트 0. 선점 서버가 닫은 뒤에는 D-M3에 따라 내보내거나 이미 끝났음(종료 코드 ≠0) — 패닉 0 | ○ | N2 |
| M2 | 높음 | **실행 중 빈틈 선점**: 마지막 클라이언트가 끊긴 뒤 새 인스턴스를 만들기 전, 원천 멈춤·재시작 때, 쓰기 오류 복구 때 수집기가 자기 인스턴스를 모두 닫으면 이름이 풀린다(G11) | 수집기가 도는 동안 ① 클라이언트 연결·끊기 200회(10초 안) ② 같은 시간에 그 이름으로 첫 인스턴스 만들기를 계속 시도 → 만들기 성공 0회, 연결 시도가 오류 2를 받은 횟수 0(231은 허용). 긍정 전제: 수집기를 끝낸 뒤에는 같은 만들기가 성공 | ○ | N1·N2·D5 |
| M3 | 높음 | **인스턴스 추가 권한이 열린 DACL**: 앱이 읽게 DACL을 넓히면서 GW·GA·FILE_APPEND_DATA까지 주면 다른 사용자·악성 프로그램이 같은 이름의 인스턴스를 더해 앱 연결을 가로챈다(G5 3b) | 수집기 파이프 SD(SDDL)에서 SYSTEM·수집기 자신의 계정이 아닌 주체의 ACE에 GA·GW·FA·FILE_APPEND_DATA(0x4)·WRITE_DAC·WRITE_OWNER 0개. 동작으로도: 수집기 계정이 아닌 토큰(디버그에서는 Low로 흉내 낸 같은 사용자, 실제 서비스에서는 일반 사용자)으로 같은 이름 인스턴스 만들기 → 오류 5 | △ | N1·N2 |
| M4 | 높음 | **Low 무결성의 읽기 전용 열기**: 무결성 표지가 없는 SD는 Low가 읽기 열기에 성공한다(G6). N5 시험을 읽기+쓰기로 하면 거짓 안심 | 같은 사용자 토큰의 Low 복사본으로 **GENERIC_READ만** 열기 → 오류 5, 읽기+쓰기도 5. 긍정 전제: 같은 사용자 Medium 읽기 열기 성공·재생 줄 1개 이상 받음. AppContainer → 거부(D-M6) | ○ / AppContainer ✕ | N5 |
| M5 | 높음 | **원격 거부가 첫 인스턴스에만 걸림**: `PIPE_REJECT_REMOTE_CLIENTS`는 인스턴스마다 정하는 값이라 다음 인스턴스·복구 경로가 빠뜨리면 SMB 클라이언트가 들어온다 | ① 0번 ② 클라이언트 10번 연결·끊기 뒤 ③ 클라이언트 3개가 붙은 동안, 각각 `\\127.0.0.1\pipe\<이름>`·`\\localhost\pipe\<이름>` 열기 → 모두 실패하거나 받은 바이트 0. 긍정 전제: 거부 플래그 없는 시험 파이프는 SMB 경로로 열림. LanmanServer가 꺼진 PC면 "판정 못함" | ○ | N4 |
| M6 | 중간 | **클라이언트 PID로 판정**: SMB 클라이언트 PID는 65279(G9), 로컬에서도 PID 재사용. 클라이언트 PID로 계정을 정하면 다른 계정 줄이 새거나 엉뚱하게 걸러진다 | 계정 B 클라이언트의 PID가 계정 A 프로세스에 재사용되어도 그 연결로 받는 A의 줄 0. PID 조회 실패·0·4·65279일 때 다른 계정 줄 0 | ✕ (NET-3b) | N3·D2 |
| M7 | 중간 | **계정 하나가 연결 자리를 다 씀**: 다른 계정 B가 연결 상한을 다 차지하면 계정 A의 앱이 못 붙는다 | B가 상한까지 쥔 동안 A의 앱이 붙거나 "수집기 없음"과 다른 고정 상태(D-M5). B를 끊으면 1분 안에 A가 붙음 | ✕ / 같은 사용자 상한 ○ | N10 |

### 1-2. 클라이언트 수명·느린 클라이언트·출력 형식

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 |
|---|---|---|---|---|---|
| M8 | 높음 | **느린 클라이언트 하나가 모두를 멈춤**(G10). N10의 "정상 앱은 계속 받음"에 시간 상한이 없음 | A는 연결만 하고 읽지 않고 B는 읽는다. 줄 1,000개 뒤 표식 줄 1개 → B가 표식을 2초 안에 받음. A가 상한을 넘으면 A만 끊김. 수집기 PID 그대로 | ○ | N10 |
| M9 | 중간 | **줄 중간에서 끊긴 흐름이 계속됨**: 밀린 몫을 버릴 때·일부만 쓰였을 때·두 스레드가 동시에 쓸 때 잘리거나 섞인 줄 | 클라이언트가 조금씩 읽는 동안 줄 5,000개 → 받은 바이트를 `\n`으로 나눈 각 줄이 모두 `RawEvent::from_json_line`으로 Some이고 원본 줄 중 하나와 같다. 몫을 버렸다면 그 뒤 그 연결에서 받은 바이트 0(끊김). 섞어 만든 가짜 줄 0 | ○ | N10·N11 |
| M10 | 중간 | **줄 구분 주입**: 재생 줄을 그대로 넘기면 한 줄 안의 날 CR, 0x0B·0x0C·NUL, U+2028·U+2029, 뒤에 붙은 글자가 앱 쪽에서 다르게 해석된다. escape된 `\n`이 든 값은 한 이벤트여야 한다 | 재생 줄 하나마다 받는 줄 0개 또는 1개. 받은 바이트에서 날 0x0A는 줄 끝에만, 날 0x0D는 0개. 이상한 줄들은 받은 줄 0(또는 버린 수로 셈). escape된 `\n` 줄은 1줄로 오고 다시 풀면 원래 값. 바로 뒤 정상 줄은 받음(긍정 전제) | ○ | N11 |
| M11 | 중간 | **D5 연결·끊기 폭주**: 원천 시작·멈춤이 겹쳐 붙어 있는데 원천이 멈춘 채 남거나, 원천이 두 개 돌거나(줄 두 번), 스레드·핸들이 샌다 | 연결·끊기 200회(10초 안, 일부는 연결 직후 닫음) 뒤: PID 그대로, 패닉 0. 마지막에 붙은 클라이언트가 그 뒤 표식 줄을 2초 안에 **정확히 1번** 받음. 수집기 HandleCount·스레드 수가 기준선 +20 이하(끝난 뒤 5초 안). ETW에서는 클라이언트 0일 때 세션 0(NET-3b) | ○ (ETW ✕) | D5·N39·N10 |
| M12 | 중간 | **조용할 때 끊김을 모름**: 서버→클라이언트만 쓰는 통로에서는 보낼 줄이 없으면 마지막 클라이언트가 떠난 것을 모른다 → 원천이 계속 돈다 | 마지막 클라이언트가 끊긴 뒤 새 줄이 없어도 n초(예 5) 안에 원천이 멈춤. 재생 모드: 끊김 +6초 뒤 덧붙인 줄을 다음에 붙은 클라이언트가 받지 않음(D-M1 (가)). ETW는 NET-3b | ○ / ETW ✕ | N39·D5 |
| M13 | 중간 | **다시 붙으면 같은 줄을 또 받음**: 재생 원천이 다시 시작할 때 처음부터 읽으면 크기가 두 배로 보인다 | 클라이언트 1이 줄 N개를 받고 끊고 1초 뒤 클라이언트 2가 붙음 → 2가 받은 줄 중 1이 받은 것과 같은 것 0(D-M1 (가)). 붙어 있는 동안 같은 줄 2번 0 | ○ | N39·D5 |
| M14 | 중간 | **클라이언트가 보낸 데이터**: 양방향이면 N8·N9 공격면이 생긴다 | 읽기+쓰기 열기 → 거부(오류 5)되거나, 열린 경우 10MiB·N8·N9 메시지를 써도 수집기 작업 집합 +1MiB 이하, 응답은 재생 줄만, 다른 클라이언트는 계속 받음, PID 그대로 | ○ | N8·N9 |
| M15 | 낮음 | **수집기 끝난 뒤 남는 것·알림**: 끝났는데 파이프가 남거나(자식이 핸들 상속), 붙어 있던 클라이언트가 끝을 모름 | 끝낸 뒤 2초 안에 그 이름 0(긍정 전제: 전에는 있음). 붙어 있던 클라이언트의 읽기가 2초 안에 EOF·오류. 수집기 PID를 부모로 하는 프로세스 0 | ○ | N20·N36 |

### 1-3. 재생 모드·인자(디버그 전용 — 릴리스로 새는지가 핵심)

| # | 심각도 | 모양 | 기대(관찰) | 자동 | 관련 |
|---|---|---|---|---|---|
| M16 | 높음 | **릴리스에서 디버그 인자가 켜짐**: 릴리스 수집기가 `--replay`·`--pipe`(띄어 쓴 꼴·대소문자 바꾼 꼴·환경 변수)를 받아들이면 가짜 기록을 진짜 서비스 이름으로 보내거나 아무 이름으로 뜬다 | `cargo build --release`의 `sumun-collector.exe`를 `--pipe=\\.\pipe\sumun-rel-test-<무작위> --replay=<표식 파일>`(과 다른 꼴)로 실행 → 5초 동안 그 이름의 파이프 0, 종료 코드 ≠0(또는 무시). 릴리스 실행 파일 바이트에 `--replay`·`--pipe=` 글자 0(긍정 전제: 디버그에는 있음) | ○ | N13·D8 |
| M17 | 중간 | **재생 줄 읽기 함정**: ① UTF-8 아닌 줄에서 따라 읽기가 끝남 ② 줄을 두 번에 나눠 쓰면 반쪽 둘 ③ 줄바꿈 없는 거대 줄(64MiB)을 다 담음 ④ 첫 줄 앞 UTF-8 BOM ⑤ 빈 줄·CRLF ⑥ 이벤트 꼴이 아닌 JSON | ① 깨진 줄 뒤 정상 줄을 받음, PID 그대로 ② 앞 절반·300ms 뒤 나머지 → 정확히 1번(원본과 같음) ③ 64MiB 줄 → 작업 집합 증가 상한(예 +16MiB) 이하, 뒤 정상 줄 받음, 거대 줄은 0 ④ BOM 뒤 첫 줄 → 받음(또는 버린 수 — 고정해 시험) ⑤ 빈 줄 0, CRLF는 LF와 같게 ⑥ 받은 줄 0, 뒤 정상 줄 받음 | ○ | N9·N11 |
| M18 | 낮음 | **재생 경로가 파일이 아님**: UNC(`\\<호스트>\share\f` — 바깥 NTLM 인증 시도 [추측]), `\\.\pipe\x`, `CON`·`NUL`·`COM1`, 폴더, 없는 파일, 잠긴 파일, 연결점 너머 | 각 경우 3초 안에 종료 코드 ≠0이거나 고정 문구로 기다림. 패닉 0, 받은 줄 0. UNC면 원격 445·139 연결 0(`192.0.2.1`). `\\.\pipe\x`면 시험 쪽 파이프 서버가 받은 연결 0 | ○ | N6·N20 |
| M19 | 낮음 | **인자 검증**: `--pipe=`(빈 값), `--pipe=C:\x\y`(파일 경로), `--pipe=\\server\pipe\x`, `--pipe=x`(앞머리 없음), `--pipe` 두 번, 디버그 빌드에서 `--pipe=<릴리스 고정 이름>`, 모르는 인자 | 각 경우 3초 안에 종료 코드 ≠0, 주어진 어느 이름의 파이프도 0, 파일 경로에 새 파일 0, 릴리스 고정 이름을 디버그 빌드가 만든 횟수 0 | ○ | N1·N13 |
| M20 | 낮음 | **수집기가 듣는 끝점**: 재생·디버그 로그용으로 포트·HTTP 상태 페이지를 엶 | 디버그 수집기 `--replay` 실행 중 `Get-NetTCPConnection -State Listen -OwningProcess <pid>`·`Get-NetUDPEndpoint -OwningProcess <pid>` 모두 빈 결과 | ○ | N6 |

사례 수: 높음 7(M1·M2·M3·M4·M5·M8·M16) / 중간 9(M6·M7·M9·M10·M11·M12·M13·M14·M17) / 낮음 4(M15·M18·M19·M20). 합 20.
일반 권한 자동 테스트로 판정할 수 있는 것: M1·M2·M4(Low)·M5·M8·M9·M10·M11(재생)·M12(재생)·M13·M14·M15·M16·M17·M18·M19·M20, M3(SDDL·Low 흉내). NET-3b·사용자 실측: M3(일반 사용자→LOCAL SERVICE 주인), M6, M7, M11·M12의 ETW, M4의 AppContainer.

## 2. 결정이 필요한 것

| # | 질문 | 선택지 | 추천 | 이유 |
|---|---|---|---|---|
| D-M1 | 재생 원천이 다시 시작할 때·늦게 붙은 클라이언트는 어느 줄부터(M13·M12) | (가) 처음 시작 때는 파일에 있던 줄부터, 그 뒤로는 붙어 있는 동안 읽은 줄만(멈춘 동안 덧붙은 줄은 버리고, 다시 시작하면 그때 파일 끝부터). 늦게 붙은 클라이언트는 붙은 뒤 줄만 / (나) 클라이언트마다 처음부터 / (다) 원천을 멈추지 않고 위치만 이어감 | (가) | 실제 ETW와 같은 꼴. 크기 두 배(M13) 없음. N39와 맞음. NET-T 세 시험은 수집기를 띄우기 전에 줄을 쓰고 앱이 곧 붙으므로 통과 [추측]. 대가: 늦게 붙은 앱은 프로그램 이름을 못 받을 수 있다(NET-3b 후보) |
| D-M2 | 통로 방향 | (가) 서버→클라이언트만(outbound) / (나) 양방향 | (가) | 클라이언트가 쓸 수 없으면 N8·N9·M14가 "열기 거부"(G7)로 판정된다. 판 확인(N12)은 수집기가 첫 줄로 판을 보내면 된다. 대가: 끊김을 쓰기로만 알 수 있어 M12가 생긴다 |
| D-M3 | 시작 때 이름이 이미 있으면(M1) | (가) 바로 끝냄 / (나) 데이터를 내보내지 않고 정한 간격으로 첫 인스턴스 만들기를 다시 시도 / (다) 인스턴스 추가로 대체 | (나) — (다)는 어느 경우에도 안 씀 | (다)는 공격자 SD를 물려받는다(G3). (가)는 서비스 재시작 한도에 걸려 멈춘 채 남을 수 있다 [추측]. (나)는 선점자가 놓는 즉시 이어진다 |
| D-M4 | 무결성 표지를 사례 기대로 고정하나(M4) | (가) 기대는 "Low·AppContainer 읽기 열기 거부"만 / (나) SDDL 꼴까지 | (가) | 검토자는 해결안을 정하지 않는다. N5 시험은 읽기 전용 열기로 해야 한다는 점만 고정 |
| D-M5 | 연결 자리 상한을 계정마다 두나(M7) | (가) 전체 상한만 / (나) 전체 + 계정마다(예 4) / (다) 다른 계정 연결은 받지 않음 | (나) | 전체 상한만 있으면 한 계정이 남의 감시를 끌 수 있다. 숫자는 NET 보고서에서 |
| D-M6 | AppContainer·Low 거부 시험(M4) | (가) Low는 자동(토큰 흉내), AppContainer는 사용자 실측 / (나) 둘 다 자동(HKCU 프로필 변경) / (다) 둘 다 사용자 실측 | (가) | (나)는 시험이 레지스트리를 바꾼다(⑤). Low는 일반 권한으로 재현됨 |

## 3. 한계

- 다른 계정·LOCAL SERVICE·관리자로 실험하지 않았다. G5·G6은 같은 사용자(주인이거나 Low로 흉내)로만. LOCAL SERVICE가 만든 파이프의 기본 DACL, 다른 계정이 M3로 인스턴스를 더할 수 있는지는 [추측].
- AppContainer는 시험하지 않았다("DACL에 ALL APPLICATION PACKAGES가 없으면 거부"는 [추측: MS 문서]).
- SMB는 같은 PC 루프백만, 원격 거부 플래그는 인스턴스 하나만 시험(M5의 이유).
- 2c에서 클라이언트가 어느 인스턴스로 먼저 가는지는 판정 못함.
- node `net.createServer().listen(pipe)`(libuv)의 FIRST 플래그·기본 SD는 실험 안 함 [추측] — M1·M2를 node로 시험하려면 먼저 실측.
- Rust `BufRead::lines()`·`File::open` 공유 모드(G12)는 문서 기억.
- 시간 값(9ms, 2초)은 한 번씩만 잼. "2초 안"·"+20"·"+16MiB"는 예시 상한 — 계획 커밋에서 판정 기준으로 다시 정한다.
- 구현이 생기면 M1·M3·M5를 코드와 대조해 다시 봐야 한다.
- net-cases F14는 이 PC의 일반 프로세스에서 G1과 다르게 나왔다(그 문서를 고칠지는 작업자 판단).
