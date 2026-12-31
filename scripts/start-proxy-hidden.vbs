' NOLE · TUBAN Private Workbench — Windowless Divert Proxy Autostart Launcher
Option Explicit

Dim fso, shell, scriptDir, kitRoot, ps1Path, psExe, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
kitRoot = fso.GetParentFolderName(scriptDir)
ps1Path = fso.BuildPath(kitRoot, "start-proxy.ps1")

If fso.FileExists(ps1Path) Then
  psExe = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe")
  If Not fso.FileExists(psExe) Then
    psExe = "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
  End If
  If Not fso.FileExists(psExe) Then
    psExe = "powershell.exe"
  End If

  On Error Resume Next
  shell.CurrentDirectory = kitRoot
  On Error GoTo 0

  cmd = """" & psExe & """ -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & ps1Path & """"
  shell.Run cmd, 0, False
End If
