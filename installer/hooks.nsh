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

; [PKG-4] 제거 전: 시스템 프록시가 이 PC(루프백)를 가리키면 경고(docs/ai/pkg-cases.md K30, D10). 설정은 읽기만 하고 바꾸지 않는다(D11).
; 설치기는 sumun이 쓴 포트를 모르므로 ProxyEnable=1인 ProxyServer, 그리고 AutoConfigURL에 127.0.0.1·localhost·[::1]이 있으면 경고한다
; (StrCmp는 대소문자를 가리지 않음). 127.1 같은 다른 표기는 놓친다 — PKG 보고서 결정 항목. 업데이트 중에는 묻지 않고,
; 조용한 제거(/S)는 막지 않는다(/SD IDOK). 관리자 권한으로 돌지만 HKCU는 제거를 시작한 사용자의 것이다(같은 계정의 승격 [추측]).
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    ReadRegDWORD $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyEnable"
    ReadRegStr $R1 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyServer"
    ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "AutoConfigURL"
    ${If} $R0 <> 1
      StrCpy $R1 ""
    ${EndIf}
    StrCpy $R1 "$R1 $R2"
    StrCpy $R3 0
    sumun_proxy_scan:
      StrCpy $R4 $R1 9 $R3
      StrCmp $R4 "" sumun_proxy_done
      StrCmp $R4 "127.0.0.1" sumun_proxy_found
      StrCmp $R4 "localhost" sumun_proxy_found
      StrCpy $R4 $R1 5 $R3
      StrCmp $R4 "[::1]" sumun_proxy_found
      IntOp $R3 $R3 + 1
      Goto sumun_proxy_scan
    sumun_proxy_found:
      MessageBox MB_OK|MB_ICONEXCLAMATION "Windows 시스템 프록시가 이 PC(127.0.0.1·localhost)를 가리키고 있습니다.$\r$\n$\r$\nsumun을 가리키던 설정이라면 제거 뒤 브라우저 등의 연결이 끊기고, 다른 프로그램이 그 포트를 차지하면 요청을 받을 수 있습니다.$\r$\n설정 > 네트워크 및 인터넷 > 프록시에서 꺼 주세요." /SD IDOK
    sumun_proxy_done:
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
  ${EndIf}
!macroend
