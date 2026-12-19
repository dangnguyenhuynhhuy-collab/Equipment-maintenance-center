@echo off
REM Mo Equipment Maintenance Center. Khong can mang. Dong cua so nay de tat app.
cd /d "%~dp0"
if not exist "server\node_modules\.bin\tsx.cmd" (
  echo Chua cai dat. Hay bam dup file cai-dat.bat truoc.
  pause
  exit /b 1
)
start "" cmd /c "timeout /t 10 >nul & start "" http://localhost:5173"
call npm run dev
pause
