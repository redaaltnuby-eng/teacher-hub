@echo off
cd /d "%~dp0"
echo Starting TeacherHub local server at http://127.0.0.1:8787/
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-local.ps1"
pause
