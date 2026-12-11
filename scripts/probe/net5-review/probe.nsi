; [NET-5 검토] 설치기 쪽 사실 보기(일반 권한, 임시 폴더 안에서만). 바꾸는 것: $EXEDIR\..\log.txt 와 ${LOCKDIR} 아래 파일뿐.
; ① /D= 로 받은 $INSTDIR 글자와 GetFullPathNameW·GetLongPathNameW 결과
; ② 셸 이름만으로 부른 sc.exe 가 어디서 찾아지는지(ExecWait·nsExec) — 같은 폴더에 심은 sc.exe 가 먼저 도는가
; ③ 실행 중(잠긴) 실행 파일 위에 File 덮어쓰기 — 조용한 설치(/S)에서 어떻게 되는가
Unicode true
RequestExecutionLevel user
OutFile "${OUT}"
InstallDir "$TEMP\sumun-net5-default"
!include LogicLib.nsh
Var Log

Function W
  Exch $R9
  FileOpen $Log "$EXEDIR\..\log.txt" a
  FileSeek $Log 0 END
  FileWriteUTF16LE $Log "$R9$\r$\n"
  FileClose $Log
  Pop $R9
FunctionEnd
!macro W s
  Push "${s}"
  Call W
!macroend

Function .onInit
  !insertmacro W "1.instdir=[$INSTDIR]"
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i 1024, w .r1, p 0) i .r0'
  !insertmacro W "1.fullpath=[$1] len=$0"
  System::Call 'kernel32::GetLongPathNameW(w "$INSTDIR", w .r2, i 1024) i .r0'
  !insertmacro W "1.longpath=[$2] len=$0"
  !insertmacro W "1.programfiles64=[$PROGRAMFILES64] sysdir=[$SYSDIR] windir=[$WINDIR]"
  IfSilent 0 +2
  !insertmacro W "1.silent=1"
FunctionEnd

Section
  ${If} "${MODE}" == "exec"
    ClearErrors
    ExecWait 'sc.exe query mark-execwait' $0
    !insertmacro W "2.execwait_bare rc=$0"
    nsExec::Exec 'sc.exe query mark-nsexec'
    Pop $0
    !insertmacro W "2.nsexec_bare rc=$0"
    ExecWait '"$SYSDIR\sc.exe" query mark-full' $0
    !insertmacro W "2.execwait_full rc=$0"
    nsExec::Exec 'cmd.exe /c exit 7'
    Pop $0
    !insertmacro W "2.nsexec_cmd rc=$0"
  ${EndIf}
  ${If} "${MODE}" == "lock"
    SetOutPath "${LOCKDIR}"
    ClearErrors
    File "/oname=sleeper.exe" "${NEWFILE}"
    ${If} ${Errors}
      !insertmacro W "3.file_over_locked errors=1"
    ${Else}
      !insertmacro W "3.file_over_locked errors=0"
    ${EndIf}
    SetOverwrite try
    ClearErrors
    File "/oname=sleeper.exe" "${NEWFILE}"
    ${If} ${Errors}
      !insertmacro W "3.file_try errors=1"
    ${Else}
      !insertmacro W "3.file_try errors=0"
    ${EndIf}
    !insertmacro W "3.after_file reached=1"
  ${EndIf}
SectionEnd
