@echo off
cd /d "%~dp0"
echo [TaskBook] Pulling latest version from GitHub...
git pull || (echo git pull failed & pause & exit /b 1)
echo Done. Close TaskBook if it is running, then double-click start-windows.bat
pause
