Unicode True
!include "MUI2.nsh"

!define APP_NAME "Trucker OS Web App"
!define APP_DIR_NAME "Trucker OS Web App"
!define APP_VERSION "4.0.0.0"
!define APP_DISPLAY_VERSION "4.0.0"
!define APP_PUBLISHER "Trucker OS (@trucker_ye)"
!define APP_URL "https://trucker-ye.online"
!define APP_SUPPORT_PHONE "+967736735733"
!define UNINSTALL_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\TruckerOSWebApp"

Name "${APP_NAME} ${APP_DISPLAY_VERSION}"
OutFile "dist\trucker-ye-online-webapp.exe"
InstallDir "$LOCALAPPDATA\${APP_DIR_NAME}"
InstallDirRegKey HKCU "${UNINSTALL_REG_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_VERSION}"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "Trucker OS (trucker-ye.online)"
VIAddVersionKey "FileDescription" "Trucker OS Web App Installer (trucker-ye.online)"
VIAddVersionKey "FileVersion" "${APP_DISPLAY_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_DISPLAY_VERSION}"

!define MUI_ABORTWARNING
!define MUI_ICON "assets\trucker-os.ico"
!define MUI_UNICON "assets\trucker-os.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "assets\installer-wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "assets\installer-wizard.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "assets\installer-header.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_BGCOLOR "0F172A"
!define MUI_TEXTCOLOR "F8FAFC"

!define MUI_WELCOMEPAGE_TITLE "Trucker OS Web App ${APP_DISPLAY_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Install the standalone Trucker OS Web App (@trucker_ye) for https://trucker-ye.online — Yemen & GCC Freight Marketplace, TMS, WMS, Live GPS, White-Label Portals, and US GAAP Escrow.$\r$\n$\r$\nSupport: ${APP_SUPPORT_PHONE}"

!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchTruckerWebApp
!define MUI_FINISHPAGE_RUN_TEXT "Launch trucker-ye.online Web App"

Function LaunchTruckerWebApp
  ExecShell "open" "$INSTDIR\TruckerOS.vbs"
FunctionEnd

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Arabic"

Section "Trucker OS Web App" SecMain
  SetOutPath "$INSTDIR"
  File "app\trucker-os.ico"
  File "app\trucker-os-light.ico"
  File "app\splash-16x9.jpg"
  File "app\manifest.json"
  File "app\TruckerOS.vbs"
  File "app\TruckerOS-Hub.html"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\${APP_DIR_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_DIR_NAME}\trucker-ye.online.lnk" "wscript.exe" '"$INSTDIR\TruckerOS.vbs"' "$INSTDIR\trucker-os.ico" 0
  CreateShortCut "$SMPROGRAMS\${APP_DIR_NAME}\Trucker OS Hub.lnk" "$INSTDIR\TruckerOS-Hub.html" "" "$INSTDIR\trucker-os-light.ico" 0
  CreateShortCut "$SMPROGRAMS\${APP_DIR_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\trucker-os.ico" 0
  CreateShortCut "$DESKTOP\Trucker OS (trucker-ye.online).lnk" "wscript.exe" '"$INSTDIR\TruckerOS.vbs"' "$INSTDIR\trucker-os.ico" 0

  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayName" "${APP_NAME} (trucker-ye.online)"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayIcon" "$INSTDIR\trucker-os.ico"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayVersion" "${APP_DISPLAY_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "URLInfoAbout" "${APP_URL}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "HelpTelephone" "${APP_SUPPORT_PHONE}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Trucker OS (trucker-ye.online).lnk"
  Delete "$SMPROGRAMS\${APP_DIR_NAME}\trucker-ye.online.lnk"
  Delete "$SMPROGRAMS\${APP_DIR_NAME}\Trucker OS Hub.lnk"
  Delete "$SMPROGRAMS\${APP_DIR_NAME}\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_DIR_NAME}"

  Delete "$INSTDIR\trucker-os.ico"
  Delete "$INSTDIR\trucker-os-light.ico"
  Delete "$INSTDIR\splash-16x9.jpg"
  Delete "$INSTDIR\manifest.json"
  Delete "$INSTDIR\TruckerOS.vbs"
  Delete "$INSTDIR\TruckerOS-Hub.html"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\profile"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNINSTALL_REG_KEY}"
SectionEnd
