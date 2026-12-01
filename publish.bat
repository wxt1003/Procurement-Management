@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PY=updater-server\.venv\Scripts\python.exe"
set "SCRIPT=updater-server\scripts\publish_release.py"

if not exist "%PY%" (
  echo [ERROR] Python venv not found: %PY%
  pause
  exit /b 1
)

if "%~1"=="" (
  "%PY%" "%SCRIPT%" --interactive
  set "CODE=%ERRORLEVEL%"
  echo.
  pause
  exit /b %CODE%
)

"%PY%" "%SCRIPT%" %*
exit /b %ERRORLEVEL%
