@echo off
setlocal
chcp 65001 >nul 2>&1
title NOLE - Fix Proxy (Restart Antigravity + Divert Proxy)
cd /d "%~dp0"
set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS_EXE%" set "PS_EXE=powershell.exe"
"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\fix-proxy.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo [LOI] Fix Proxy ket thuc voi ma loi %RC%. Xem logs\fix-proxy.log.
  pause
)
exit /b %RC%
