@echo off
setlocal
cd /d "%~dp0"

if not exist "..\.venv-pdf-helper\Scripts\python.exe" (
  echo [ERROR] Python virtual environment not found: ..\.venv-pdf-helper
  pause
  exit /b 1
)

if not exist ".env" (
  if exist ".env.example" copy /Y ".env.example" ".env" >nul
)

for /f "tokens=1,2 delims==" %%A in (.env) do (
  if /I "%%A"=="PORT" set "APP_PORT=%%B"
)
if not defined APP_PORT set "APP_PORT=8000"

echo [INFO] Starting PDF helper service at http://localhost:%APP_PORT%
..\.venv-pdf-helper\Scripts\python -m uvicorn app:app --host 0.0.0.0 --port %APP_PORT%

pause
