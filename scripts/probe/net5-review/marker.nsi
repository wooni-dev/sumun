; [NET-5 검토] 심은 실행 파일 흉내: 실행되면 자기 폴더의 부모에 marker.txt 한 줄(명령줄)을 덧붙이고 끝난다. 일반 권한.
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "${OUT}"
Section
  FileOpen $0 "$EXEDIR\..\marker.txt" a
  FileSeek $0 0 END
  FileWriteUTF16LE $0 "ran: $CMDLINE$\r$\n"
  FileClose $0
SectionEnd
