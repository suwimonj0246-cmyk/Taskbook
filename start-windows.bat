@echo off
chcp 65001 >nul
title TaskBook
cd /d "%~dp0"
set PY=python
where py >nul 2>nul && set PY=py
if not exist .venv (
  echo [TaskBook] First run: creating Python environment...
  %PY% -m venv .venv || (echo Python not found. Install from python.org and tick "Add python.exe to PATH". & pause & exit /b 1)
)
call .venv\Scripts\activate.bat
echo [TaskBook] Checking packages...
python -m pip install -q --disable-pip-version-check -r requirements.txt
echo [TaskBook] Running at http://localhost:8000  (close this window to stop)
start "" cmd /c "timeout /t 3 >nul & start http://localhost:8000"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
pause
