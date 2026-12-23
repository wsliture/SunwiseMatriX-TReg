@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0offline-manager.ps1" logs %*
exit /b %errorlevel%
