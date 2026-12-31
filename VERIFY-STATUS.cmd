@echo off
chcp 65001 >nul 2>&1
title AYA - Verify Workbench Status
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0verify.ps1" %*
exit /b %ERRORLEVEL%
