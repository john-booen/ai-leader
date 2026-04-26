@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv-pdf-helper\Scripts\python.exe" (
  echo [ERROR] Python virtual environment not found.
  pause
  exit /b 1
)

echo [INFO] Starting PDF helper service at http://localhost:8000
.\.venv-pdf-helper\Scripts\python -m uvicorn "main(1)(1):app" --host 0.0.0.0 --port 8000

pause
