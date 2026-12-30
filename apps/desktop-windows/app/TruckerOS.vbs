' Trucker OS Desktop Launcher (@trucker_ye) — https://trucker-ye.online
Option Explicit

Dim shell, fso, targetUrl, localAppData, appVariant, profileDir, candidates, candidate, launched
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

targetUrl = "https://trucker-ye.online"
appVariant = "hub"
If WScript.Arguments.Count > 0 Then
  appVariant = LCase(Trim(WScript.Arguments(0)))
End If
localAppData = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
profileDir = localAppData & "\Trucker OS\profile-" & appVariant
launched = False

candidates = Array( _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe", _
  localAppData & "\Microsoft\Edge\Application\msedge.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
  localAppData & "\Google\Chrome\Application\chrome.exe" _
)

For Each candidate In candidates
  If fso.FileExists(candidate) Then
    shell.Run """" & candidate & """ --app=" & targetUrl & " --user-data-dir=""" & profileDir & """ --class=""TruckerOS""", 1, False
    launched = True
    Exit For
  End If
Next

If Not launched Then
  shell.Run targetUrl, 1, False
End If
