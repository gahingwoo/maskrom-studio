; The command line (packaging/cli): the folder "bin" of the app goes onto the
; PATH of the person who installs, without administrator rights. Only an
; installation for all users, which has them, uses the computer's PATH.
; Nothing here stops the installation: the app's page "AI assistant" shows the
; state and has a button.
!macro cliPath WHAT
  InitPluginsDir
  File "/oname=$PLUGINSDIR\cli-path.ps1" "${PROJECT_DIR}\packaging\cli\windows\path.ps1"
  StrCpy $R8 "user"
  ${if} $installMode == "all"
    StrCpy $R8 "machine"
  ${endif}
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\cli-path.ps1" ${WHAT} "$INSTDIR\bin" $R8'
  Pop $R8
  DetailPrint "Command line, ${WHAT}: $R8"
!macroend

!macro customInstall
  !insertmacro cliPath default
!macroend

!macro customUnInstall
  ; An installer that replaces this version runs this uninstaller first.
  ${if} ${isUpdated}
    !insertmacro cliPath update
  ${else}
    !insertmacro cliPath uninstall
  ${endif}
!macroend
