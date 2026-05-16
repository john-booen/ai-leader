@echo off
setlocal

set "NODEJS_HOME=C:\Program Files\nodejs"
if exist "%NODEJS_HOME%\node.exe" (
  set "PATH=%NODEJS_HOME%;%PATH%"
)

cd /d "%~dp0backend"
if errorlevel 1 (
  echo [ERROR] Cannot enter backend folder.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm is not available in PATH.
  pause
  exit /b 1
)

powershell -ExecutionPolicy Bypass -File .\smoke-test.ps1
if errorlevel 1 (
  echo.
  echo [ERROR] Smoke test failed. Please send this screen to me.
) else (
  echo.
  echo [OK] Smoke test passed.
)

pause
