Unicode True

Name "Hockey Simulator Manager Portable"
OutFile "..\..\exports\windows\Hockey-Simulator-Manager-Portable.exe"
SilentInstall silent
RequestExecutionLevel user
Icon "..\..\assets\icons\icon.ico"

Section "PortableRun"
  SetOutPath "$LOCALAPPDATA\HockeySimulatorManagerPortable"
  CreateDirectory "$LOCALAPPDATA\HockeySimulatorManagerPortable\mods"
  File "..\..\exports\windows\HockeySimulatorManager.exe"
  File "..\..\exports\windows\*.pck"
  File /nonfatal "..\..\exports\windows\*.dll"
  Exec '"$LOCALAPPDATA\HockeySimulatorManagerPortable\HockeySimulatorManager.exe"'
SectionEnd
