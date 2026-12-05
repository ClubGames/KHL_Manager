Unicode True
!include "MUI2.nsh"

Name "Хоккейный Симулятор Менеджера"
OutFile "..\..\exports\windows\Hockey-Simulator-Manager-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\HockeySimulatorManager"
RequestExecutionLevel user

!define MUI_ICON "..\..\assets\icons\icon.ico"
!define MUI_UNICON "..\..\assets\icons\icon.ico"
!define MUI_ABORTWARNING

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "license.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\HockeySimulatorManager.exe"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Russian"

Section "Install"
  SetOutPath "$INSTDIR"
  File "..\..\exports\windows\HockeySimulatorManager.exe"
  File "..\..\exports\windows\*.pck"
  File /nonfatal "..\..\exports\windows\*.dll"

  CreateDirectory "$INSTDIR\mods"
  CreateDirectory "$SMPROGRAMS\Хоккейный Симулятор Менеджера"
  CreateShortcut "$SMPROGRAMS\Хоккейный Симулятор Менеджера\Хоккейный Симулятор Менеджера.lnk" "$INSTDIR\HockeySimulatorManager.exe"
  CreateShortcut "$DESKTOP\Хоккейный Симулятор Менеджера.lnk" "$INSTDIR\HockeySimulatorManager.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Хоккейный Симулятор Менеджера.lnk"
  RMDir /r "$SMPROGRAMS\Хоккейный Симулятор Менеджера"
  Delete "$INSTDIR\HockeySimulatorManager.exe"
  Delete "$INSTDIR\*.pck"
  Delete "$INSTDIR\*.dll"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
