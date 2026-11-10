# [SEC-7] 켤 때·끌 때 안내: CA 등록, 시스템 프록시        커밋: ecdb172..(이 문서 커밋)

## 한 줄 요약
sumun을 켤 때와 끌 때 두 가지를 확인해 알려 줍니다. ① sumun 루트 CA가 Windows에 등록돼 있으면 "쓰지 않으면 `npm run ca -- uninstall`"을 알립니다. ② Windows 시스템 프록시 설정이 sumun 포트(또는 sumun이 없는 루프백 포트)를 가리키면 경고합니다. 둘 다 **읽기만** 하고, 설정을 바꾸지 않습니다.

## 왜 필요했나
- **CA 등록은 sumun을 꺼도 남습니다.** 등록된 동안 개인키가 새면 모든 사이트를 진짜처럼 흉내 낼 수 있습니다(sec-cases S11).
- **시스템 프록시가 꺼진 sumun 포트를 가리키면,** 그 포트를 먼저 연 아무 프로그램이 다른 앱의 트래픽(로그인 토큰 포함)을 받습니다(S9·S26). 어제 8080으로 쓰고 오늘 9000으로 켜는 경우가 가장 흔합니다(검토 사례 W9).

## 권장하는 쓰는 법 (SEC 결정 Q7)
- **Windows 시스템 프록시를 켜지 말고, 기록할 브라우저 창만 따로 여세요:**
  `chrome.exe --user-data-dir=%TEMP%\sumun-chrome --proxy-server=127.0.0.1:8080`
  - 다른 앱(메신저, 업데이트 등)의 트래픽이 섞이지 않고, sumun을 꺼도 그 창만 닫으면 끝입니다.
- 시스템 프록시를 이미 켰다면 `Windows 설정 > 네트워크 및 인터넷 > 프록시`에서 끕니다.
- `HTTP_PROXY`·`HTTPS_PROXY` 환경 변수(curl·npm·git이 씀)는 sumun이 읽지 않습니다. 설정했다면 sumun을 끌 때 함께 지우세요.

## 언제 무엇이 나오나
| 때 | 시스템 프록시 | CA |
|---|---|---|
| 켤 때(시작 줄 뒤, 최대 3초 — 시작을 늦추지 않음) | 이 sumun 포트를 가리키면 ⚠ 한 줄 / 루프백의 **다른** 포트(127.0.0.2 같은 다른 주소 포함)를 가리키면 "그 포트에는 sumun이 없음" ⚠ 한 줄 | 사용자 저장소에 등록됨 → uninstall 안내 / 옛 sumun CA → "옛" 안내 / **컴퓨터 저장소**에 있음 → "uninstall로 못 지움, 관리자 권한으로 certlm.msc" |
| 끌 때(Ctrl+C, 최대 0.8초) | 아직 이 포트를 가리키면 ⚠ 한 줄 | 아직 등록됨 → uninstall 안내 |
| 포트가 막혀 시작 실패 | 이 포트를 가리키면 ⚠ "지금 이 포트의 다른 프로그램이 트래픽을 받고 있을 수 있음" | (보지 않음) |
- `--decrypt`를 주지 않아도 확인합니다(등록된 CA의 위험은 복호화와 상관없음). CA를 새로 만들지는 않습니다.
- 읽기에 실패하거나 시간 안에 끝나지 않으면 **아무 줄도 나오지 않습니다**. "안전합니다"라고 말하지 않으려는 것입니다.
- Ctrl+C를 두 번 누르거나 창을 X로 닫으면 끌 때 안내는 나오지 않습니다. 그래서 켤 때도 같은 내용을 보입니다.

## 어디를 읽나
```
HKCU ...\Internet Settings            ProxyEnable=1일 때 ProxyServer, AutoConfigURL(PAC 주소)
HKCU ...\Internet Settings\Connections  연결별 이진 값(VPN 포함, 백업 사본 SavedLegacySettings 제외)
HKLM 정책 ProxySettingsPerUser=0        그때만 컴퓨터 전체 설정(HKLM)
HKLM ...\Connections\WinHttpSettings    WinHTTP(서비스·업데이트가 쓰는 프록시)
HKCU ...\SystemCertificates\Root        키 이름(지문) 목록 먼저 — 약 30ms. 필요할 때만 인증서 내용까지
```
- 모두 `C:\Windows\System32\reg.exe query`만 씁니다. PAC 파일의 **내용**은 받지 않습니다(네트워크 요청·코드 실행이 필요해 새 위험).
- 주소는 브라우저처럼 숫자로 바꿔서 비교합니다: `127.1`, `2130706433`, `0x7f.1`, `[::1]`, `localhost`, `:08080`이 모두 같은 곳입니다(검토 실험 r4). `ftp=` 항목과 Chrome이 쓰지 않는 깨진 표기는 뺍니다.
- 경고에는 레지스트리 값을 그대로 찍지 않습니다. sumun이 정리한 주소·포트와 정해진 출처 이름(사용자 설정·연결 설정·PAC 주소·컴퓨터 설정·WinHTTP)만 나옵니다. 값에 화면을 속이는 제어 문자가 있어도 터미널로 나가지 않습니다.

## 예시 줄
```
sumun: ⚠ Windows 시스템 프록시(사용자 설정)가 이 sumun(127.0.0.1:8080)을 가리킵니다 — 다른 앱의 트래픽도 모이고, sumun을 끈 동안 다른 프로그램이 이 포트를 열면 그 트래픽을 받습니다. 브라우저만 기록하려면 시스템 프록시를 끄고(설정 > 네트워크 및 인터넷 > 프록시) Chrome을 --proxy-server로 따로 여세요.
sumun: 루트 CA가 아직 Windows에 등록돼 있습니다(sumun을 꺼도 남습니다) — 쓰지 않으면 npm run ca -- uninstall로 해제하세요.
```
(테스트 속 가짜 레지스트리로 만든 줄입니다. 이 PC는 시스템 프록시가 꺼져 있고 CA가 등록돼 있지 않아 실제로는 아무 줄도 나오지 않습니다.)

## 구현 중 발견해 고친 것
- CA 확인이 컴퓨터 저장소 읽기를 먼저 시작해 둔 채 사용자 저장소 읽기 실패로 빠져나가면, 처리되지 않은 오류가 남아 **sumun이 꺼질 수 있었습니다**. 기존 테스트가 잡았고, 두 읽기를 함께 기다리게 고쳤습니다.
- 이때 원인을 보려고 같은 테스트를 더 돌리다가 멈춤 장치(3회 연속 실패)가 켜졌고, "계속" 답으로 풀었습니다.

## 확인한 것
| 예상 | 결과 |
|---|---|
| E217 구현 전 새 테스트 24개 모두 assertion 실패 | 일치 — 24 / 24, 오류 0 [확인됨] |
| E218 구현 뒤 전체 실패 0, SEC 대기 중 실패 1 | 첫 실행 **불일치**(TLS-4c K7 한 번 실패 — 예전부터 흔들리던 시간 테스트, 단독 15/15) → 다시 실행 일치: 866개 실패 0 [확인됨] |
| E219 실제 레지스트리·저장소·`node src/index.ts` | 일치 — 이 PC에서 켤 때·끌 때·실패 줄 0개(498ms·61ms·56ms), 시작 줄만 나옴, 포트 선점 때 종료 1과 포트 문구 [확인됨: `node scripts/probe/sec7-real.mjs`] |
| E220 [탐색] 부분별 시간 | 시스템 프록시 읽기 57ms, CA 확인 26ms(컴퓨터 저장소까지 363ms) [확인됨] |

## 먼저 볼 코드
- `src/notice/sysproxy.ts:36` — parseProxyList: 프록시 문자열을 항목별로 나누고 URL로 숫자 정규화
- `src/notice/sysproxy.ts:65` — parseConnBlob: Connections 이진 값의 flags·프록시·PAC 주소
- `src/notice/sysproxy.ts:130` — readSystemProxy: 어느 레지스트리 키를 읽는지(reg query만)
- `src/notice/sysproxy.ts:154` — reachesSumun: sumun이 실제로 받는 주소(127.0.0.1·::1·localhost 등)
- `src/notice/sysproxy.ts:164` — proxyNotices: 단계별 경고 줄(값 원문 없음)
- `src/notice/ca-state.ts:29` — caRegistration: 키 목록 먼저, 필요할 때만 Blob, 두 읽기를 함께 기다림
- `src/notice/ca-state.ts:43` — caNotices: CA 안내 문구
- `src/notice/notices.ts:20` — collectNotices: 시간 제한과 실패 처리
- `src/ca/winstore.ts:96` — userRootThumbprints: 키 이름(지문)만 읽기
- `src/index.ts:148` — 켤 때 안내(기다리지 않음), `src/index.ts:152` — 끌 때 안내, `src/index.ts:131` — 시작 실패 때 안내

## SEC 보고서에 올릴 것
- **실제로 켜진 상태의 실측은 못 함**: 시스템 프록시를 sumun 포트로 켜 두거나 CA를 등록한 상태에서 경고가 실제로 나오는지는 PC 설정을 바꿔야 해서, 사용자 확인 뒤 SEC 마무리 실측에서 봐야 합니다. Ctrl+C 끌 때 안내도 사람이 터미널에서 눌러야 볼 수 있습니다.
- Windows 다른 앱(WinINet)이 프록시 문자열을 Chrome과 똑같이 해석하는지는 확인하지 않음(검토 범위 밖).
- 사용자 저장소의 키 이름은 스스로 검증하지 않음(안내용 — 남이 키를 심으면 "등록됨" 안내가 더 나올 뿐).
- TLS-4c K7 흔들림 3번째. 이번 변경으로 sumun을 켤 때마다 reg·PowerShell이 함께 실행돼 테스트 부하가 늘었을 수 있습니다 [추측].
- 실패가 남은 채 같은 테스트를 돌리는 횟수 규칙(O57)을 원인 확인 재실행으로 넘김 — 방식 감사 대상.
