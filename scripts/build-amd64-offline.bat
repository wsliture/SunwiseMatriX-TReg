@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-amd64-offline.ps1" %*
exit /b %errorlevel%
