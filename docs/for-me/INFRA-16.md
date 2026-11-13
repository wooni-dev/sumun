# [INFRA-16] Rust 개발 환경 설치        커밋: d1b56a9(계획)..(이 문서 커밋)

## 한 줄 요약
이 PC에서 Rust로 Windows 프로그램을 빌드하고 테스트할 수 있게 됐습니다. 그 과정에서 Windows의 **스마트 앱 컨트롤**이 서명 없는 Rust 도구를 막아서, 직접 끄셨습니다.

## 설치한 것
| 무엇 | 왜 필요한가 | 어디 | 크기 |
|---|---|---|---|
| Visual Studio Build Tools 2022 (C++ 도구 + Windows SDK) | Rust가 Windows `.exe`를 만들 때 쓰는 링커와 Windows 라이브러리 | `C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools` | 3,435MB (SDK 따로) |
| rustup → Rust 1.100.0 (rustc, cargo) | Rust 컴파일러와 빌드·테스트 도구 | `%USERPROFILE%\.rustup`, `%USERPROFILE%\.cargo` | 1,339MB + 171MB |
| (이미 있었음) WebView2 157 | 나중에 Tauri가 화면을 그릴 때 씀 | Windows 기본 | — |

## 스마트 앱 컨트롤에서 일어난 일
```
 cargo --version
   └→ .cargo\bin\cargo.exe (rustup이 넣은 안내 프로그램)
        └→ .rustup\toolchains\…\bin\cargo.exe  ← 서명 없음
             └→ 스마트 앱 컨트롤: "평판을 모르는 서명 없는 프로그램" → 실행 차단 (os error 4551)
```
- 우리가 앞으로 빌드할 프로그램(테스트 실행 파일, sumun 앱)도 모두 서명이 없어 같은 이유로 막힙니다. 그래서 끄는 것 말고는 개발할 방법이 사실상 없었습니다.
- 끈 뒤에도 **Microsoft Defender 백신은 그대로** 동작합니다. 출처를 모르는 프로그램을 실행하지 않는 습관이 남은 방어선입니다.
- 나중에 sumun을 다른 사람에게 배포한다면, 받는 쪽의 스마트 앱 컨트롤 때문에 **코드 서명**이 필요합니다(PKG 단계에서 다시 봅니다).

## 확인한 것
| 예상 | 결과 |
|---|---|
| E451 C++ 도구 설치 확인 | 일치 [확인됨] |
| E452 `rustc`·`cargo` 버전 출력 | 첫 확인 불일치(스마트 앱 컨트롤 차단) → 끈 뒤 일치 [확인됨] |
| E453 확인용 크레이트 `cargo test` 1개 통과 | 일치 [확인됨] |
| E454 시간·크기 기록 | 15.8분 + 1.5분, 위 표 |

## 먼저 볼 코드
- `scripts/probe/infra16-hello/src/lib.rs:2` — `add`: 확인용 함수(제품 코드 아님)
- `scripts/probe/infra16-hello/src/lib.rs:9` — `add_works`: 링커와 `cargo test`가 동작하는지 보는 테스트 하나

## 다음
[INFRA-17] Rust 테스트를 멈춤 장치에 연결. 결정 1~3(테스트 위치 `test/`, cargo-nextest, 큰 단위 테스트는 Node) 답을 받은 뒤 검토 에이전트에게 빈틈 사례를 먼저 받습니다.
