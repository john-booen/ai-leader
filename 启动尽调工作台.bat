@echo off
setlocal

set "BASE_DIR=%~dp0"
set "NODEJS_HOME=C:\Program Files\nodejs"
set "PARSER_DIR=%BASE_DIR%..\mineru-parser-service"
set "PARSER_URL=http://localhost:8010"
set "PARSER_PY=%PARSER_DIR%\.venv\Scripts\python.exe"
if exist "%NODEJS_HOME%\node.exe" (
  set "PATH=%NODEJS_HOME%;%PATH%"
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing '%PARSER_URL%/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if errorlevel 1 (
  if exist "%PARSER_PY%" if exist "%PARSER_DIR%\app.py" (
    echo [INFO] Starting MinerU parser service...
    start "MinerU 文档解析服务" /min cmd /c "cd /d ""%PARSER_DIR%"" && ""%PARSER_PY%"" -m uvicorn app:app --host 0.0.0.0 --port 8010"
    ping 127.0.0.1 -n 4 >nul
  )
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

where qcc >nul 2>nul
if errorlevel 1 (
  echo [WARN] qcc-agent-cli not found in PATH.
  echo [WARN] If you want QCC data enrichment, run: npm install -g qcc-agent-cli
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
start "" "http://localhost:3002"
call npm start

echo.
echo [INFO] Server process exited.
pause
