@echo off
setlocal

set "BASE_DIR=%~dp0"
set "NODEJS_HOME=C:\Program Files\nodejs"
set "PROJECT_ROOT=%BASE_DIR%dd-workbench-3001"
set "BACKEND_DIR=%PROJECT_ROOT%\backend"
set "APP_URL=http://localhost:3001"
set "PDF_HELPER_DIR=%BASE_DIR%pdf-helper-service"
set "PDF_HELPER_URL=http://localhost:8000"
set "PDF_HELPER_PY=%BASE_DIR%.venv-pdf-helper\Scripts\python.exe"

if exist "%NODEJS_HOME%\node.exe" (
  set "PATH=%NODEJS_HOME%;%PATH%"
)

if not exist "%BACKEND_DIR%\package.json" exit /b 1

powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing '%PDF_HELPER_URL%/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if errorlevel 1 (
  if exist "%PDF_HELPER_PY%" if exist "%PDF_HELPER_DIR%\app.py" (
    start "PDF Helper Service" /min cmd /c "cd /d ""%PDF_HELPER_DIR%"" && ""%PDF_HELPER_PY%"" -m uvicorn app:app --host 0.0.0.0 --port 8000"
    ping 127.0.0.1 -n 4 >nul
  )
)

where node >nul 2>nul
if errorlevel 1 exit /b 1

where npm >nul 2>nul
if errorlevel 1 exit /b 1

powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing '%APP_URL%/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if not errorlevel 1 (
  start "" "%APP_URL%"
  exit /b 0
)

cd /d "%BACKEND_DIR%"
if errorlevel 1 exit /b 1

if not exist node_modules (
  call npm install
  if errorlevel 1 exit /b 1
)

start "DD Archive Workbench" /min cmd /c "cd /d ""%BACKEND_DIR%"" && npm start"

ping 127.0.0.1 -n 5 >nul
start "" "%APP_URL%"

endlocal
