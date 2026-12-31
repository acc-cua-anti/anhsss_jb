@echo off
chcp 65001 >nul 2>&1
title AYA - Restart Local Divert Proxy (Port 50100)
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-proxy.ps1" -Restart
echo.
pause
