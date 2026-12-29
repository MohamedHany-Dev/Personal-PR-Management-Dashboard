; "Delete the application data" in the uninstaller means the GitHub token too. That one is not in
; the data folder but in Windows Credential Manager, under the name credentials.rs gives it.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; 1 is a "generic" credential, the kind that programs store for themselves.
    System::Call 'advapi32::CredDeleteW(w "github-token.PRFlow", i 1, i 0)'
  ${EndIf}
!macroend
