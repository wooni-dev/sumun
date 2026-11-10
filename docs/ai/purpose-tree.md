# 목적 나무

상태: ⬜ 미착수 / 🔨 진행 중 / ✅ 완료 / ⚠ 결정 필요
권한: Claude는 상태 변경과 작은 기능 추가만 할 수 있다(보고서에 표시). 최종 목적과 큰 기능을 추가·삭제·이동하거나 근거를 바꾸려면 사용자 승인이 필요하다.

## 최종 목적
내 PC에서 오가는 HTTP(S) 요청과 응답을 Wireshark처럼 실시간으로 보고, 그 과정을 직접 만들면서 HTTPS와 인증서의 동작 원리를 이해한다.

### 완료 조건 (목표)
- 브라우저의 프록시를 `127.0.0.1:8080`으로 설정하면, HTTPS 사이트의 요청과 응답(메서드, URL, 상태 코드, 헤더, 본문)이 대시보드 목록에 실시간으로 나타난다.
- 목록에서 하나를 고르면 요청과 응답의 상세 내용을 볼 수 있다.
- 호스트, 메서드, 상태 코드로 필터링할 수 있다.
- 루트 CA를 만들고, 등록하고, 해제하는 방법이 명확하다. 개인키는 저장소 밖에 있다.
- 사용자가 `docs/for-me/` 문서만 읽고 HTTPS 복호화 흐름을 설명할 수 있다.

### 하지 않을 것 (현재 기준)
- HTTP/2, HTTP/3, WebSocket 내용 해석
- 패킷 스니핑(Npcap) — 나중에 추가 기능으로 검토
- 요청 수정·재전송(Fiddler의 breakpoint 같은 기능)
- 다른 PC나 휴대폰의 트래픽

## 나무

```
최종 목적: HTTP(S) 실시간 모니터 + 동작 원리 이해
 ├ [PRX] HTTP 프록시 — 왜: 평문 요청을 중계하며 기록하는 뼈대         ✅ (보고서 승인 2026-11-07, 후속 PRX-3·4 완료)
 │   ├ [PRX-T] 큰 단위 테스트: 실제 curl → 프록시 → 목적지 → 기록(Flow)   ✅  → test/prx/PRX-T-regression.test.ts  (2026-11-07 AUDIT-5 결정 (가))
 │   ├ [PRX-1] 요청 중계 (받기 → 실제 서버로 전달 → 응답 돌려주기)       ✅  → src/proxy/server.ts, headers.ts
 │   │         + 열린 프록시·루프·Host·hop-by-hop·오류 응답 (docs/ai/prx1-cases.md 배정 "1")
 │   ├ [PRX-1b] 요청 쪽 방어: 잘못된 URL·Host, 요청 스머글링 파서, 헤더 크기·개수   ✅  → src/proxy/  의존: PRX-1
 │   │         (prx1-cases.md 배정 "1b". 2026-11-07 Claude가 추가 — 작은 기능 추가, 보고서에 표시)
 │   ├ [PRX-1c] 목적지 쪽·견고성: 타임아웃, 대용량 스트리밍, 응답 경계, Upgrade, 포트 설정   ✅  → src/proxy/  의존: PRX-1b
 │   │         (prx1-cases.md 배정 "1c". 2026-11-07 PRX-1b에서 나눔 — 작은 기능 추가, 보고서에 표시)
 │   ├ [PRX-2] 요청/응답을 Flow로 기록 (prx2-cases.md 배정 "2")         ✅  → src/flow/flow.ts, server.ts   의존: PRX-1
 │   ├ [PRX-2b] 기록의 자원 상한·나머지 경계 (prx2-cases.md 배정 "2b")   ✅  → src/proxy/server.ts   의존: PRX-2
 │             (2026-11-07 PRX-2에서 나눔 — 작은 기능 추가, 보고서에 표시)
 │   ├ [PRX-3] Flow 모양 보완: 시작 알림, 목적지 칸(target), 본문 도중 타임아웃, 실패 코드 bad-response   ✅  → src/flow/flow.ts, src/proxy/server.ts  (PRX 보고서 결정 2, 3, 4, 10)
 │   └ [PRX-4] 실행 진입점 `npm start` + 포트 값 검사(A10)   ✅  → src/index.ts, src/cli.ts  (PRX 보고서 결정 6)
 ├ [TLS] HTTPS 복호화 — 왜: 트래픽 대부분이 HTTPS라 내용을 보려면 필요  ✅ (보고서 승인 2026-11-08, 결정 1·2는 TLS-4c로 처리)  의존: PRX-2
 │   ├ [TLS-T] 큰 단위 테스트: CONNECT → 프록시가 TLS 종료 → 복호화한 요청을 기록 → 검증한 HTTPS 목적지로   ✅  → test/tls/TLS-T.test.ts  (대기 풀림 2026-11-08: TLS-4가 src/tls/mitm.ts를 만듦, 2개 통과)
 │   ├ [TLS-1] CONNECT 터널 (복호화 없이 그대로 통과)                    ✅  → src/tls/tunnel.ts  (tls1-cases.md 배정 "1")
 │   ├ [TLS-1b] 터널 견고성: half-close, 대용량, 연결 타임아웃, 동시 300개, 종료   ✅  → src/tls/tunnel.ts  (배정 "1b". 2026-11-07 TLS-1에서 나눔 — 작은 기능 추가)
 │   ├ [TLS-2] 루트 CA 생성·보관 ⚠ 개인키 보호                          ✅  → src/ca/ca.ts  (tls2-cases.md 배정 "2")
 │   ├ [TLS-2b] CA 보관 견고성: 원자적 쓰기, 동시 실행, 심어 둔 링크, 키 파일 ACL   ✅  → src/ca/ca.ts  의존: TLS-2  (배정 "2b". 2026-11-08 TLS-2에서 나눔 — 작은 기능 추가)
 │   ├ [TLS-3] 호스트별 인증서 즉석 발급                                 ✅  → src/ca/ca.ts  의존: TLS-2  (tls3-cases.md 배정 "3")
 │   ├ [TLS-4] TLS 종료 후 복호화한 요청을 Flow로 기록                   ✅  → src/tls/mitm.ts  의존: TLS-1, TLS-3  (tls4-cases.md 배정 "4")
 │   ├ [TLS-4b] 복호화 견고성: 핸드셰이크 타임아웃·비TLS·h2, 파이프라이닝·Upgrade, 캐시 상한·만료, 실패 원인 세부, 터널 주소 목록   ✅  → src/tls/  의존: TLS-4  (배정 "4b". 2026-11-08 TLS-4에서 나눔 — 작은 기능 추가)
 │   └ [TLS-4c] 복호화 터널 안 헤더 제한(유휴·느린 헤더 연결을 닫음, 408), 목적지 인증서 검증 실패를 목록 밖까지 bad-certificate로   ✅  → src/tls/mitm.ts, src/proxy/server.ts  의존: TLS-4b  (TLS 보고서 결정 1·2, tls4c-cases.md 배정 "4c")
 ├ [STO] 저장소 — 왜: 지나간 요청을 다시 보고 화면에 전달해야 함         ✅ 보고서 승인(2026-11-08), STO-5 완료로 ✅(결정 14)  → src/store/  의존: PRX-2, TLS
 │   ├ [STO-T] 큰 단위 테스트: curl 평문 요청·HTTPS 복호화 요청·닿지 않는 목적지 → 저장소 → 알림(요약)·목록·필터·상세(사본), 상한으로 오래된 것부터   ✅  → test/sto/STO-T.test.ts  (대기 풀림 2026-11-08: STO-4가 src/store/attach.ts를 만듦, 2개 통과)
 │   ├ [STO-1] 저장·요약·상세·알림(진행 중 → 완료, 구독자 격리, 출력 안전)   ✅  → src/store/store.ts  (sto-cases.md 배정 "STO-1")
 │   ├ [STO-2] 보관 상한: 256MiB·10,000건·진행 중 1,000개, 오래된 것부터, 메모리가 실제로 풀림   ✅  → src/store/store.ts  의존: STO-1
 │   ├ [STO-3] 필터(호스트·메서드·상태 코드)와 페이지   ✅  → src/store/filter.ts  의존: STO-1
 │   ├ [STO-4] 프록시 연결(시작·끝 함께, 프록시 하나)과 실행 진입점   ✅  → src/store/attach.ts, src/index.ts  의존: STO-1~3
 │   └ [STO-5] 바이트 상한은 완료부터·남길 완료가 없을 때만 진행 중(R2, 사용자 답 2026-11-08), 모르는 필터 조건 이름은 오류(R7)   ✅  → src/store/store.ts, src/store/filter.ts  (STO 보고서 결정 2·7)
 │         (STO-1~4: 2026-11-08 Claude가 나눔, STO-5: STO 보고서 결정 — 작은 기능 추가, 보고서 승인 2026-11-08)
 ├ [UI] 대시보드 — 왜: 목록 + 상세 + 필터를 실시간으로 보기              ✅ (보고서 승인 2026-11-08, UI-6과 실제 CA 최종 확인 2026-11-09 끝 — UI-report.md 실행 증거 5)  → src/dashboard/  의존: STO
 │   ├ [UI-T] 큰 단위 테스트: STO-T 행동 → 대시보드 페이지·API(토큰)·필터·상세·본문·실시간 알림·지우기, 다른 출처·리바인딩 Host·프록시를 거친 요청은 거부   ✅ (대기 풀림 2026-11-08: UI-5가 app.js를 만듦, 2개 통과)  → test/ui/UI-T.test.ts
 │   ├ [UI-1] 서버 골격과 요청 보호: 127.0.0.1·포트 점유, Host·Origin·Sec-Fetch-Site·Via, 실행마다 토큰, 보안 헤더, npm start 연결   ✅  → src/dashboard/server.ts, src/cli.ts, src/index.ts  (ui-cases.md 배정 "UI-1")
 │   ├ [UI-2] 프록시 쪽 대시보드 차단: 대시보드 포트로 가는 평문·CONNECT 거부와 안내   ✅  → src/proxy/server.ts, src/tls/, src/index.ts  (배정 "UI-2", 사례 ui2-cases.md)
 │   ├ [UI-2b] 포트 점유 검사의 self-connect 결함(UI-3 중 발견): 아무도 없는 포트를 점유로 보지 않음   ✅  → src/proxy/server.ts, src/dashboard/server.ts  (사례 ui2b-cases.md, 2026-11-08 사용자 결정 A — Claude가 추가)
 │   ├ [UI-3] 조회 API: 목록(필터·페이지)·상세·본문·지우기   ✅  → src/dashboard/api.ts  (배정 "UI-3")
 │   ├ [UI-4] 실시간 통로: SSE, 연결 상한, 느린 구독자, 재연결   ✅  → src/dashboard/events.ts  (배정 "UI-4")
 │   ├ [UI-5] 화면: 목록·상세·필터·실시간 갱신, 안전한 출력(textContent·숨은 문자·punycode), 텍스트·16진 본문, 큰 값, "복호화 꺼짐" 안내   ✅  → src/dashboard/public/app.js, view.js  (배정 "UI-5")
 │   ├ [UI-5b] 화면 보강: 래스터 이미지 미리보기(D-9), 압축 해제 상한(D-10), 본문 내려받기   ✅  → src/dashboard/public/  (UI-5에서 나눔 — U21·U28 재배정, 2026-11-08 Claude가 추가)
 │   ├ [UI-6] 화면 고침(UI 보고서 결정 1·3·4·5·6·8·9): 필터 스로틀, 터널 끝남 표시, 토큰을 sessionStorage로, 빈 아이콘, 헤더 UTF-8 다시 풀기, loopback 안내·403 문구   ✅  → src/dashboard/  (UI 보고서 결정 — 2026-11-08 사용자 승인)
 │   └ [UI-7] 호스트 필터 0건 안내: "도메인 전체로 찾습니다(예: example.com)" 고정 문구   ✅  → src/dashboard/public/  (UI 보고서 결정 23 — 2026-11-09 사용자 승인)
 │         (UI-T·UI-1~5: 2026-11-08 Claude가 나눔 — 작은 기능 추가, 보고서에 표시)
 └ [SEC] 안전장치 — 왜: MITM 도구는 잘못 쓰면 내 PC의 보안 구멍이 됨     🔨 확인 대기(하위 노드 끝 2026-11-10 — 감사·검토·보고서 전)  모든 기능에 걸침  (사례·결정 docs/ai/sec-cases.md, 2026-11-09)
     ├ [SEC-T] 큰 단위 테스트: UI-T 행동 → 목적지 인증서가 상세에, ::1 같은 포트 차지, localhost 개발 서버 기록 / 리바인딩(루프백·사설로 풀리는 공개 이름) 403·CONNECT 거절, 옵션으로 해제   ✅ (대기 풀림 2026-11-10: SEC-8이 peer-cert.ts를 만듦, 2개 통과)  → test/sec/SEC-T.test.ts
     ├ [SEC-1] 루프백 바인딩(127.0.0.1, 2026-11-09부터 ::1 같은 포트도 차지 — SEC-5) (PRX-1, UI에서 함께 검증)
     ├ [SEC-2] CA 키를 저장소 밖에 두고 git에서 제외 (TLS-2에서 함께 검증)
     ├ [SEC-3] CA 등록·해제 명령과 안내 ⚠ Windows 인증서 저장소를 바꾸므로 사용자 확인 필요   ✅  → src/ca/winstore.ts, src/ca/command.ts, src/ca-cmd.ts  (sec3-cases.md 배정 "3")
     ├ [SEC-4] 리바인딩 차단: 공개 이름이 루프백·사설로 풀리면 403·CONNECT 거절, --allow-local-names   ✅  → src/proxy/server.ts, src/tls/tunnel.ts, src/cli.ts  (Q1, 사례 sec4-cases.md)
     ├ [SEC-5] [::1] 같은 포트 차지(프록시·대시보드)   ✅  → src/net/loopback.ts, src/proxy/server.ts, src/dashboard/server.ts, src/index.ts  (Q2, 사례 sec5-cases.md)
     ├ [SEC-6] 코드 폴더 권한 검사(--decrypt·ca 시작 때 거부와 안내)   ➖ 빼기(2026-11-10 사용자 결정 — 혼자 쓰는 PC, 남는 위험은 SEC 보고서에. 사례 sec6-cases.md, 병합하지 않은 브랜치 feat/SEC-6)
     ├ [SEC-7] 켤 때·끌 때 CA 등록 안내, 시스템 프록시 설정 읽기 경고(시작 실패 때도)   ✅  → src/notice/, src/ca/winstore.ts, src/index.ts  (Q4·Q7, 사례 sec7-cases.md)
     └ [SEC-8] 목적지 인증서(주체·발급자·SAN·SHA-256·유효 기간)를 기록·대시보드 상세에   ✅  → src/tls/peer-cert.ts, src/proxy/server.ts, src/flow, src/store, src/dashboard/public  (Q6, 사례 sec8-cases.md)
           (SEC-T·SEC-4~8: 2026-11-09 Claude가 나눔 — 작은 기능 추가, 보고서에 표시)
```

## 개발 순서 (Claude 제안, 사용자 승인 대기)
PRX → TLS → STO → UI. 다른 기능이 기대는 것부터 만든다. SEC는 각 단계 안에서 함께 검증한다.
- 근거: [PRX-2]의 Flow 형태에 TLS, STO, UI가 모두 의존한다. 그래서 가장 먼저 확정한다(map.md의 #공유).
