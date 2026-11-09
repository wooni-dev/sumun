# SEC-4 사례: 리바인딩 차단 규칙의 우회·오탐 (O10: 검토 에이전트가 제안)

출처: 2026-11-09, 별도 컨텍스트의 검토 에이전트. 준 것은 사용자 결정 Q1(`docs/ai/sec-cases.md`)의 규칙 문구뿐이고 구현 방법은 알려 주지 않았다. 읽은 것: `src/proxy/server.ts`, `src/tls/tunnel.ts`, `src/tls/mitm.ts`, `src/cli.ts`, `docs/ai/sec-cases.md`, `docs/ai/ui2-cases.md`, `test/`의 lookup 주입(grep). 실험은 127.0.0.1·::1과 주입 lookup만, 시스템 설정은 바꾸지 않음.
규칙(사용자 결정 Q1): 요청 이름이 IP 표기·`localhost`·`*.localhost`가 아닌데 풀린 주소가 루프백·사설·링크 로컬·미지정이면 거절(평문 403, CONNECT 거절). `--allow-local-names`로 끔.

## 실험 (`scripts/probe/sec4-review/`) [확인됨: 에이전트]
- `node scripts/probe/sec4-review/r1-forms.ts`: 평문 URL은 `LOCALHOST`·전각·소프트 하이픈 → `localhost`, `localhost%2e` → `localhost.`, `127.1`·`0x7f.1`·`127.0.0.1.` → `127.0.0.1`, `0` → `0.0.0.0`, `[::ffff:127.0.0.1]` → `[::ffff:7f00:1]`. CONNECT는 `LOCALHOST.:443` → `localhost.`(끝 점 남음), `127.0.0.1.:443`은 IP가 아니라 lookup으로. `isSelfAddress('fe80::1%12')` → TypeError. Windows에서 `0.0.0.0`·`::ffff:127.0.0.1`은 127.0.0.1 리스너에, `::`는 ::1 리스너에 닿음.
- `node scripts/probe/sec4-review/r2-proxy.ts`: lookup이 `[127.0.0.2(닫힘), 127.0.0.1]`이면 평문·CONNECT 모두 둘째 주소로 넘어가 `LOCAL-SECRET`. lookup이 받는 이름은 끝 점이 남음. **CONNECT 대상이 자기 포트이고 lookup이 `fe80::1%1`을 주면 프로세스가 TypeError로 종료**.
- `node scripts/probe/sec4-review/r3-hostname.mjs`: 컴퓨터 이름 → fe80 2개 + 사설 v4 2개, 기본 lookup은 범위 ID를 뗌.

## 우회 사례
| # | 요약 | 심각도 |
|---|---|---|
| R1 | 주소 여러 개 중 첫 주소만 보면 통과(공개 + 127.0.0.1, 첫 주소 RST) — 평문 Happy Eyeballs·CONNECT 재시도가 둘째로 넘어감 [확인됨] | 높음 |
| R2 | 매핑·줄이지 않은 v6·대문자·`::`·`0.0.0.0`·`0/8` 표기를 정규화하지 않으면 놓침 | 높음 |
| R3 | 172.16/12 경계, 169.254/16, fe80::/10, fc00::/7, fec0::/10, 100.64/10 등 범위 누락 | 중간 |
| R4 | v4를 품은 v6(NAT64 `64:ff9b::/96`·`64:ff9b:1::/48`, compatible `::a.b.c.d`, 6to4, Teredo) | 중간/낮음 |
| R5 | 피해자 PC의 전역 IPv6·공유기 WAN 공인 IP로 풀림(0.0.0.0에 열린 서버·hairpin) | 중간 |
| R6 | `*.localhost` 예외를 악성 DNS가 공격자 IP로 답하면 출처를 얻은 뒤 바꿈 | 낮음~중간 |
| R7 | 예외 판정 글자 실수(`localhost.evil.com`, `x.localhost.evil.com`, `evil-localhost`, `localhost..`) — 경로마다 글자 모양(끝 점)이 다름 | 중간 |
| R8 | IP 표기 그대로(`0.0.0.0` 등) — 규칙상 허용, 브라우저 출처가 IP라 읽기는 불가, Chrome 루프백 예외에 0.0.0.0이 없음 | 낮음~중간 |
| R9 | `CONNECT 127.0.0.1.:443`(숫자 + 끝 점)을 IP로 볼지 | 낮음 |
| R10 | 주입 lookup이 IP가 아닌 글자를 돌려주면 분류가 "공인"으로 보고 연결 때 다시 해석(TOCTOU) | 낮음 |
| R11 | 범위 ID 주소 `fe80::1%12`로 분류 함수가 예외 → 프로세스 종료(지금도 자기·대시보드 포트에서) [확인됨] | 중간 |
| R12 | `--allow-local-names`가 루프 508·대시보드 403까지 끄거나, 검사 순서로 UI-2 문구·횟수가 바뀜 | 높음 |
| R13 | 새 검사를 위해 평문에서 따로 먼저 해석하면 V10(이중 해석) 부활 | 중간(구현 실수 시) |
| R14 | 경로 누락(평문, CONNECT 불투명, CONNECT 복호화, ws://는 CONNECT) — checkConnect 한 곳과 평문 lookup 한 곳이면 덮임 | 중간 |
| R15 | 리다이렉트 — 프록시는 따라가지 않음, 새 요청은 다시 검사(우회 아님) | 낮음 |

## 오탐 (막으면 안 되는 정상 사용)
| # | 정상 사용 | 규칙대로라면 |
|---|---|---|
| F1 | hosts 파일 개발 이름(`myapp.test`, Valet `*.test`) → 127.0.0.1 | 막힘(옵션 필요) |
| F2 | `lvh.me`, `*.nip.io`, `sslip.io`, `localtest.me` | 막힘 |
| F3 | 사내망·VPN split DNS(`jira.company.com` → 10.x) | 막힘 |
| F4 | 공유기·NAS(`router.asus.com`, `fritz.box`, `*.plex.direct`) | 막힘 |
| F5 | Tailscale `*.ts.net` → 100.64/10, `fd7a:115c:a1e0::/48` | 100.64/10·ULA를 넣으면 막힘 |
| F6 | WSL·Hyper-V `*.mshome.net` → 172.16/12 | 막힘 |
| F7 | Docker `kubernetes.docker.internal`·`host.docker.internal` | 막힘 |
| F8 | mDNS `printer.local` | 막힘 |
| F9 | 컴퓨터 이름 `http://DESKTOP-XXX:3000/` | 막힘 |
| F10 | 호텔·카페 Wi-Fi 로그인 화면 | 막힘 |
| F11 | NAT64 망에서 모든 공인 사이트가 `64:ff9b::<공인 v4>` | 접두어 통째 차단이면 전부 막힘 — 품은 v4로 판정해야 함 |
| F12 | `localhost`, `localhost.`, `127.0.0.1`, `[::1]`, 직접 IP | 허용(바른 동작) |
| F13 | **기존 테스트** TLS-1·TLS-1b·TLS-4·TLS-4b·TLS-4c·UI-2가 공개 이름(`rebind.test`, `hang.test`, `evil.test`, `myhost` 등)을 127.0.0.1로 풀어 씀 | 막힘 → 테스트 수정 필요(사용자 허용) |
| F14 | 로컬 앱의 공개 이름 → 127.0.0.1 연동 | 막힘 |

## 사용자 결정 (2026-11-09, "모두 추천대로")
| # | 정한 것 |
|---|---|
| A (에이전트 Q1·Q2) | 100.64/10(CGNAT·Tailscale)과 IPv6 ULA fc00::/7·옛 site-local fec0::/10도 내부 주소로 막는다 |
| B (Q8) | 예약 TLD(`.test`·`.local`·`.internal`)는 예외로 두지 않는다(규칙 문구 그대로) |
| C (Q13) | 깨지는 기존 테스트(F13)는 프록시 설정에 `allowLocalNames: true`만 더해 원래 시험 내용을 지킨다 — 구현 중 사용자가 채팅으로 "테스트 수정 허용" |
| 나머지 | 에이전트 추천대로: Q3 0/8·127/8·10/8·172.16/12·192.168/16·100.64/10·169.254/16·224/4·240/4(브로드캐스트 포함) / Q4 매핑 `::ffff:`·`::ffff:0:`·compatible `::a.b.c.d`·NAT64 `64:ff9b::/96`·`64:ff9b:1::/48`는 품은 v4로, 6to4·Teredo는 겉모양 / Q5 이 PC 네트워크 인터페이스 주소도 막음(WAN IP는 남는 위험) / Q6 하나라도 내부면 전체 거절 / Q7 예외 이름은 끝 점·대소문자 정규화 뒤 `localhost`·`*.localhost`만, 예외 이름도 루프백 아닌 주소면 거절, `127.0.0.1.`은 끝 점을 뗀 IP 표기로 / Q9 거절 기록(rejected 403) + 터미널 안내 한 줄(실행마다 한 번) / Q10 응답에 이름·주소 넣지 않음, nosniff·no-store / Q11 순서 = 루프 508 → 대시보드 403 → 리바인딩 403, 옵션은 앞의 둘을 끄지 않음 / Q12 옵션은 전부 끄기만(이름 목록은 SEC 보고서 결정 항목) / Q14 분류는 범위 ID를 떼고 IP가 아닌 결과는 거절, 예외를 던지지 않음(`isSelfAddress`의 TypeError도 고침) |
- Q9의 "대시보드 차단과 구별되는 표시"는 기록 모양(Flow error code, #공유)을 바꾸지 않으려고 같은 `rejected 403`으로 두고, 터미널 안내 줄로 구별한다 [추측] → SEC 보고서 결정 항목.

## 에이전트의 정할 것 Q1~Q14 (요약)
100.64/10(Q1)·ULA(Q2) 막기, 특수 주소는 명시 목록 + 0/8·브로드캐스트·멀티캐스트(Q3), 매핑·compatible·NAT64는 품은 v4로 판정·6to4·Teredo는 겉모양(Q4), 자기 인터페이스 주소도 막기(Q5), 일부만 사설이어도 전체 거절(Q6), 예외 이름은 정규화 뒤 `localhost`·`*.localhost`만 + 예외 이름도 루프백이 아닌 주소면 거절(Q7), 예약 TLD 예외 여부(Q8 — 사용자 결정), 거절 기록 남김 + 터미널 안내 한 줄(Q9), 응답에 이름·주소를 넣지 않음(Q10), 검사 순서 = 루프 508 → 대시보드 403 → 리바인딩 403(Q11), 옵션은 전부 끄기만·이름 목록은 보고서로(Q12), 기존 테스트 처리(Q13 — 사용자 결정), 분류 함수는 범위 ID 제거·IP 아닌 결과 거절·예외 없음(Q14).
