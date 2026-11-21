; [PKG-3] sumun NSIS 설치 hook(tauri.conf.json bundle.windows.nsis.installerHooks)
; 제거 때 사용자가 "앱 데이터 삭제"를 골랐고(기본 꺼짐) 업데이트가 아닐 때만, sumun 데이터 폴더 %LOCALAPPDATA%\sumun 을 지운다
; (설정 settings.json, 웹뷰 저장소 webview\, 나중의 CA 키 ca\ — docs/ai/pkg-cases.md D10·K38). 다른 곳은 지우지 않는다.
; 모든 사용자 설치(perMachine)라 제거기는 관리자 권한으로 돈다 — SetShellVarContext current로 제거한 사용자의 폴더를 고른다.

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RMDir /r "$LOCALAPPDATA\sumun"
  ${EndIf}
!macroend
