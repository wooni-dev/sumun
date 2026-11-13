# [INFRA-17] Rust 테스트를 멈춤 장치에 연결        커밋: 70c9f11([RULE])·0bb67cf(계획)..(이 문서 커밋)

## 한 줄 요약
이제 Rust 테스트도 Node 테스트처럼 `npm test` 한 번으로 돌고, **같은 테스트가 3번 연속 실패하면 멈추는 장치**에 그대로 세어집니다. 검토 에이전트가 찾은 빈틈 32개(R1~R32) 가운데 이번 범위의 것은 테스트로 만들어 막았습니다.

## 어떻게 동작하나
```
 npm test
   ├─ Node 테스트 (node --test)  ─────────────────────────────┐
   └─ Rust 테스트 (Cargo.toml이나 test/**/*.rs가 있을 때만)      │
        ① 실행 전 검사: test/ 밖 #[test], #[ignore], #[cfg], #[path],   │
           밖을 가리키는 include, process::exit, 환경 변수, 설정 파일,   │
           Cargo 테스트 대상 → 하나라도 걸리면 "rust::scan" 등 실패      │
        ② test/<폴더>/<이름>.rs로 묶음 파일을 새로 만듦                  │
        ③ cargo nextest를 고정 설정으로(재시도 0, 시간 제한)             │
        ④ 결과(JUnit) → 키 "test/core/proxy.rs::테스트이름"              │
           빌드 실패 → "rust::build" 실패                                 │
   합치기 ◀──────────────────────────────────────────────────────────┘
   → 연속 실패 셈(3번이면 멈춤), last-run.json(rust 칸), 종료 코드(어느 쪽이든 실패면 ≠ 0)
```
- `cargo test`를 직접 치면 hook이 막습니다. 셈 밖에서 "한 번만 더" 돌려 보는 것을 막기 위해서입니다.
- red 확인(`npm run test:red -- test/core/proxy.rs`)은 **파일에 선언된 테스트가 모두 실행되고 모두 실패해야** 통과합니다. 실패마다 "단언 실패"인지 "그 밖 패닉(todo! 등)"인지도 보여 줍니다.

## 실제로 확인한 것 (임시 프로젝트에 진짜 Rust 크레이트)
| 상황 | 결과 |
|---|---|
| 실패하는 Rust 테스트로 `npm test` 3번 | 셈 1 → 2 → 3, 3번째에 "⛔ 같은 테스트가 3회 연속 실패" |
| 컴파일 오류 | `rust::build` 실패로 셈, 종료 코드 1, "전체 실행" 아님으로 기록 |
| red에서 하나가 통과 | ⛔ "구현 전인데 통과함" |
| red에서 단언 1개·todo! 1개 실패 | ✅, "단언 실패 1개, 그 밖 패닉 1개" |
| `src/` 안에 테스트 | `rust::scan` 실패("src/lib.rs:2 test-outside") |

## 예상과 결과
| 예상 | 결과 |
|---|---|
| E455 nextest 설치 | 일치 — 0.9.151 [확인됨] |
| E456 nextest 결과 형식 기록 | 기록 — `process::exit(0)`이 "통과"로 나와서, 테스트 파일 안 `process::exit`를 금지했습니다 |
| E457 새 테스트가 구현 전에 모두 실패 | 일치 — 50개 모두 단언 실패 [확인됨] |
| E458 전체 테스트 | 일치 — 294 / 294 [확인됨] |
| E459 실제 크레이트로 3회 멈춤·빌드 실패 | 일치 [확인됨] |
| E460 `cargo test` 차단, `cargo build` 허용 | 일치 [확인됨] |

## 남은 한계 (기록만)
- 스레드 안에서만 단언하고 기다리지 않는 테스트(R24), 제품 코드 쪽 도우미나 환경 변수에 판정을 맡기는 것(R21 일부), build.rs가 실행 중에 결과 파일을 쓰는 것(R32 일부), 셸이 아니라 다른 프로그램 안에서 cargo를 띄우는 것은 막지 못합니다. 마지막 방어선은 PR 감사와 check-method입니다.
- CORE로 넘긴 것: 큰 단위 테스트가 낡은 실행 파일을 쓰지 않게 하기(R30).

## 먼저 볼 코드
- `scripts/rust-tests.mjs:280` — `runRust`: 검사 → 묶음 쓰기 → nextest 실행 → 결과 읽기, 못 돌면 고정 키 실패
- `scripts/rust-tests.mjs:89` — `scanSources`: 실행 전 정적 검사 규칙
- `scripts/rust-tests.mjs:47` — `makeHarness`: test/ 아래 파일로 묶음 글자 만들기
- `scripts/rust-tests.mjs:177` — `parseNextestJunit`: JUnit → 키·실패(재시도·시간 초과 포함)
- `scripts/rust-tests.mjs:204` — `combineRun`: Node·Rust 결과와 종료 코드 합치기
- `scripts/rust-tests.mjs:224` — `redCheck`: red의 "선언 = 실행, 모두 실패"
- `.claude/hooks/guard.mjs:32` — `RUST_TEST_RE`: `cargo test` 직접 실행 차단 규칙
- `scripts/test.mjs:49` — `runRust` 호출: Node 다음에 Rust를 돌리는 자리

## 다음
[CORE] 큰 단위 시작: 큰 단위 테스트 CORE-T(Node로, 실제 프로그램을 밖에서 실행) → 첫 작은 단위는 평문 HTTP 요청 하나를 중계해 Tauri 창에 한 줄 보이기. 이때 저장소 루트에 `Cargo.toml`을 만듭니다.
