@echo off
REM Chay Equipment Maintenance Center trong cua so thu nho (dung khi tu chay luc mo Windows).
REM Dong cua so nay hoac chay dung-app.bat de tat app. Khi chay an (chay-an.vbs) thi dung dung-app.bat.
title EMC - app dang chay (dong cua so nay de tat app)
cd /d "%~dp0"
netstat -ano | findstr LISTENING | findstr /C:":3001 " >nul
if not errorlevel 1 (
  echo App da dang chay roi.
  timeout /t 5 >nul
  exit /b 0
)
if not exist "server\node_modules\.bin\tsx.cmd" (
  echo Chua cai dat. Hay bam dup file cai-dat.bat truoc.
  if not "%~1"=="an" pause
  exit /b 1
)
call npm run dev
