@echo off
setlocal

set "NODEJS_HOME=C:\Program Files\nodejs"
if exist "%NODEJS_HOME%\node.exe" (
  set "PATH=%NODEJS_HOME%;%PATH%"
)

cd /d "%~dp0backend"
if errorlevel 1 (
  echo [ERROR] Cannot enter backend folder.
  echo Expected: %~dp0backend
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js LTS, then reopen this script.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm is not available in PATH.
  echo Please reinstall Node.js LTS and reopen this script.
  pause
  exit /b 1
)

if not exist package.json (
  echo [ERROR] package.json not found in backend folder.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [INFO] First run detected, installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo [INFO] Starting backend server...
start "" "http://localhost:3001"
call npm start

echo.
echo [INFO] Server process exited.
pause

