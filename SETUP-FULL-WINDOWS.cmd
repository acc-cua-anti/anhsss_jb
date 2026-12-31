@echo off
chcp 65001 >nul 2>&1
title AYA - NAM Private Workbench (Full Windows 1-Click Setup)
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-full-windows.ps1" %*
exit /b %ERRORLEVEL%
