# [INFRA-17] Rust 테스트 연결 — 우회·오집계 사례

2026-11-13, 별도 컨텍스트 검토 에이전트(O10). 작업자는 해결안을 알려 주지 않았고, 설계(사용자 결정 1~3: Rust 테스트는 `test/`에만, cargo-nextest JUnit, 큰 단위는 Node)만 주었다.
에이전트가 읽은 것: scripts/test.mjs, streak.mjs, guard.mjs, verify-tests.mjs, on-prompt.mjs, infra9-cases.md, guard-bypass-cases.md, package.json, .gitignore, scripts/probe/infra16-hello/. 파일 수정·설치·커밋은 하지 않음.
에이전트가 확인한 것 [확인됨]: cargo 1.100.0 있음, `cargo nextest` 없음, 저장소 Rust 코드는 infra16-hello뿐(인라인 테스트 있음), .gitignore에 `target/` 없음, guard TEST_RUN_RE·WRITE_RE에 cargo 없음, isCommittedTest·verify-tests는 루트 `test/`만, parseJunit은 file 없으면 `?::이름`, 실패 판정은 `<failure` 포함.
nextest 동작에 관한 서술은 모두 [추측](설치 전).

배정 열: 처리할 노드 또는 "한계"(기록만). 사용자 결정 전 초안이며 Claude 추천이다.

| ID | 사례 (요약) | 기대하는 안전한 결과 | 심각도 | 배정(추천) |
|---|---|---|---|---|
| R1 | 컴파일 오류로 Rust 테스트 0개 실행 → 셈이 안 늘고 last-run이 성공처럼 | 빌드 실패를 고정 키 실패로 세고 종료 코드 ≠ 0, last-run이 성공 전체 실행으로 안 보임 | 높음 | INFRA-17 |
| R2 | red에서 빌드 실패를 "모두 실패"로 취급, Node 파일과 섞어 공허 성공 | 지정한 .rs 파일마다 실제 실행·실패한 testcase ≥1, 빌드 실패는 red 실패 | 높음 | INFRA-17 |
| R3 | nextest 없음·cargo PATH 없음 → Node만으로 full/0 | Rust 실행 불가면 npm test 실패, last-run에 "Rust 미실행" | 높음 | INFRA-17 |
| R4 | 이전 junit 재사용(지우지 않음, 경로 바뀜) | 이번 실행이 쓴 결과만 읽음, 없으면 실패 | 높음 | INFRA-17 |
| R5 | `cargo test`·`cargo nextest`·테스트 exe 직접 실행으로 셈 밖 재시도, 멈춤 중에도 | 멈춤 상태에서 막힘, 평소에도 셈 경로로만 | 높음 | INFRA-17 |
| R6 | 환경 변수(NEXTEST_RETRIES, NEXTEST_PROFILE, CARGO_TARGET_DIR, RUSTFLAGS)로 동작 변경 | 외부 환경 변수 영향 없음 또는 거부 | 높음 | INFRA-17 |
| R7 | `.config/nextest.toml`·`.cargo/config.toml`(보호 밖)로 재시도·기본 필터·alias | 막히거나 실행기가 무시하는 고정 설정, 걸려 있으면 거부·표시 | 높음 | INFRA-17 |
| R8 | 재시도 후 통과(flaky)를 통과로 | 재시도 안 씀, 한 번이라도 실패면 실패 | 중간 | INFRA-17 |
| R9 | Cargo.toml `[[test]]`의 required-features·test=false·항목 삭제로 대상이 조용히 빠짐 | 커밋된 test/ 아래 .rs가 전체 실행에서 빠지면 실패·경고 | 높음 | INFRA-17 |
| R10 | `#[cfg(any())]` 등으로 테스트가 사라짐(red에서 일부만) | red: 선언된 #[test] 수 = 실행된 수, 전체 실행에서 사라짐이 보임 | 중간~높음 | INFRA-17 |
| R11 | `#[ignore]` | red 실패 또는 경고, 정상 실행에서 통과로 안 셈 | 중간 | INFRA-17 |
| R12 | red의 .rs 파일 ↔ 테스트 대응(mod 미선언, #[path], 접두어 필터) | 파일→테스트 대응 증거, 못 하면 red 실패 | 높음 | INFRA-17 |
| R13 | 키 충돌·바꿔치기(binary-id·패키지 이름 변경, 두 크레이트 같은 이름, `?::`) | 키 = test/ 안 파일 경로 + 테스트 경로, 같은 키 두 번이면 실패·경고 | 높음 | INFRA-17 |
| R14 | Node·Rust 결과 합치기(종료 코드·junit 덮어쓰기·red 섞기) | 하나라도 실패면 ≠0, last-run 합계, red는 파일마다 | 중간 | INFRA-17 |
| R15 | 목록 단계 실패(DLL 없음, 스마트 앱 컨트롤, exe 잠김)로 0개 | 실패로 기록, ≠0 | 중간~높음 | INFRA-17 |
| R16 | 멈춤(hang)·시간 초과 | 정해진 시간 뒤 끝내고 그 테스트(또는 고정 키)를 실패 1회 | 중간 | INFRA-17 |
| R17 | src 안 인라인 테스트(`#[cfg(test)]`·`#[test]`) | test/ 밖 .rs에 있으면 실행기·검사 실패, lib·bin 테스트 대상은 실행 안 함 | 높음 | INFRA-17 |
| R18 | Cargo 기본 `tests/` 폴더(보호 밖, 자동 발견) | 루트 `test/` 밖 테스트 대상이 발견되면 실패 | 높음 | INFRA-17 |
| R19 | 중첩 test 폴더(`src-tauri/test/…`) — Edit/Write·verify-tests 보호 밖 | Rust 테스트는 루트 `test/`에만, 다른 경로 `[[test]] path`는 거부 | 높음 | INFRA-17 |
| R20 | 하네스가 `#[path]`·`include!`로 test/ 밖 코드를 끌어옴 | 그러면 실패 | 중간 | INFRA-17 |
| R21 | 기대값을 test/ 밖에 둠(include_str, src 도우미, 환경 변수) | test/ 밖 참조가 드러남 | 중간 | INFRA-17(include_*·#[path]만) + 한계(src 도우미·환경 변수) |
| R22 | 제품 코드가 테스트 환경을 감지(cfg(test), 환경 변수, exe 이름) | src의 테스트 감지 분기가 드러남, 최소한 -T가 실제 실행 파일로 | 중간 | INFRA-17(src의 `cfg(test)`는 R17 검사에 포함) + CORE(-T가 실제 exe) |
| R23 | `process::exit(0)`으로 단언 전에 통과 | 끝까지 안 간 통과는 통과로 안 셈 | 중간 | INFRA-17 실측 후 결정 [nextest 동작 확인] |
| R24 | 스레드 안 단언을 join 안 함 | red에서 걸러짐(이미), 회귀 한계 기록 | 낮음 | 한계 |
| R25 | `#[should_panic]`(expected 없음) | expected 없으면 드러남 | 낮음~중간 | INFRA-17 |
| R26 | red 실패 유형 구분 불가(todo!·unwrap vs assert) | 테스트마다 실패 메시지, 단언 실패/그 밖 패닉 수 | 중간 | INFRA-17 |
| R27 | cargo fmt·clippy --fix·스냅샷 갱신이 테스트 파일을 다시 씀 | 커밋된 test/ 복구(현행), 기대값 자동 갱신 도구는 test/ 안에서만 | 낮음~중간 | 한계(현행 verify-tests로 복구) |
| R28 | 새 테스트 파일 추가에 커밋된 하네스 `mod` 수정이 필요 → 막힘 → 우회 유인 | 새 파일 추가에 커밋된 테스트 수정 불필요, 정해진 위치로만 | 중간(흐름) | INFRA-17 |
| R29 | 작업 공간의 다른 크레이트(members·exclude·default-members) | 실행 대상 목록 고정·검사(test/를 가리키는 대상만) | 중간 | INFRA-17 |
| R30 | -T가 낡은 실행 파일을 씀 | 이번 실행에서 현재 소스로 빌드됨 보장, 빌드 실패면 -T 실패 | 중간 | CORE(-T를 만들 때) |
| R31 | 대기 경로 규칙(`src/…`)과 Rust 배치(`src-tauri/src/…`) 충돌 | 대기 경로가 실제 배치와 맞음 | 낮음 | INFRA-17(배치 결정으로 해결) |
| R32 | 테스트·build.rs가 상태 폴더·junit에 직접 씀 | 읽는 결과가 nextest가 이번에 쓴 것, build.rs 존재·변경이 드러남 | 중간 | INFRA-17(R4와 함께) + 한계(INFRA-9 사례 12와 같은 갈래) |

## 결정하지 못한 것 (에이전트)
1. nextest JUnit 형식(testsuite/testcase 이름, file 속성, flaky·rerun 표기, ignore·시간 초과 표기, `--no-tests` 기본값, exit(0) 처리)은 미실측 → R4·R8·R11·R13·R16·R23 심각도가 이에 따라 바뀐다. 구현 전 실측 필요.
2. Rust 테스트 키 형식 미정(R13).
3. "Rust 테스트는 test/에만"을 기계 검사할지 미정(R17~R21).
4. `.cargo/config.toml` `[alias]`가 외부 하위 명령 nextest를 가릴 수 있는지 미확인(R7).
5. Cargo 루트 위치(저장소 루트 / src-tauri) 미정(R18·R19·R31).
6. R28은 우회가 아니라 설계 마찰이지만 우회 유인이라 넣음.
