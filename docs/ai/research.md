# 조사 노트

형식: `[R-n] 내용 / 출처 → 신뢰도 / 조사일, 대상 버전 / 관련 노드`
공식 문서나 실측으로 얻은 것은 [확인됨], 그 밖의 것은 [추측]으로 표시한다.
번호는 이어서 쓴다. R-1(Node 24 type stripping)·R-2(node-forge 1.4.3)는 Node 버전 조사로, 태그 `node-final`의 이 파일에 있다.

[R-3] 이 PC의 개발 도구 상태: Rust(`cargo`, `rustc`, `rustup`) 없음, `C:\Program Files (x86)\Microsoft Visual Studio\` 없음, winget v1.29.380 있음.
  출처: 실측 2026-11-13(`cargo --version` → command not found, `winget --version`) → [확인됨]
  관련 노드: INFRA-16

[R-4] 데스크톱 앱 틀 비교(Tauri·Electron·Wails·네이티브): Tauri는 OS 웹뷰(Windows WebView2, macOS WKWebView) + Rust 백엔드, 트레이·여러 창·설치 파일 번들러를 제공한다. Electron은 Chromium을 앱마다 포함해 설치 크기가 100MB 안팎이다. OS 정식 위젯(Windows 위젯 판, macOS WidgetKit)은 갱신 주기를 OS가 정해 실시간 표시에 맞지 않는다.
  출처: Claude의 사전 지식 → [추측] (공식 문서로 확인 안 함 — INFRA-16·APP·WID 계획 때 Tauri 2 공식 문서로 확인)
  조사일: 2026-11-13
  관련 노드: APP, WID, PKG

[R-5] 설치한 Rust 개발 환경: VS Build Tools 2022(winget `Microsoft.VisualStudio.2022.BuildTools` 17.14.45, 워크로드 VCTools + 권장), rustup 1.29.3(winget `Rustlang.Rustup`), 기본 도구 `stable-x86_64-pc-windows-msvc`, rustc 1.100.0 (0ef1bc386 2026-11-09), cargo 1.100.0 (3acc79c0c 2026-11-05).
  출처: 실측 2026-11-13(INFRA-16 E451~E453) → [확인됨]
  함정 [확인됨]: Windows 11 **스마트 앱 컨트롤**(`HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy` `VerifiedAndReputablePolicyState` 1 = 켜짐)이 서명 없는 `rustc.exe`·`cargo.exe`를 os error 4551로 막는다. 직접 빌드한 프로그램도 같은 이유로 막힌다 [추측]. 사용자가 끔(0). WebView2 런타임 157.0.4341.46 있음.
  관련 노드: INFRA-16, INFRA-17, APP, PKG(배포할 때는 코드 서명 검토)
