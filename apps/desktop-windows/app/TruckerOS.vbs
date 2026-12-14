' Trucker OS Desktop Launcher (@trucker_ye) — https://trucker-ye.online
Option Explicit

Dim shell, fso, targetUrl, localAppData, profileDir, candidates, candidate, launched
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

targetUrl = "https://trucker-ye.online"
localAppData = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
profileDir = localAppData & "\Trucker OS\profile"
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
