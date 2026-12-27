; What VRX itself put into Windows goes with it, but not when a newer one follows.
; The name is IDENTITY in crates/vrx-app/src/start.rs.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\${APP_ID}"
  ${endIf}
!macroend
