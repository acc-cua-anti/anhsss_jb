@echo off
chcp 65001 >nul 2>&1
title AYA - Uninstall and Restore Original Antigravity
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1" %*
exit /b %ERRORLEVEL%
