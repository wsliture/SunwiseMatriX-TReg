@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-arm64-offline.ps1" %*
exit /b %errorlevel%
