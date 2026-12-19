@echo off
REM Cai dat Equipment Maintenance Center lan dau (can mang internet).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Chua co Node.js tren may. Dang mo trang tai Node.js, hay cai ban LTS roi chay lai file nay.
  start "" https://nodejs.org/
  pause
  exit /b 1
)
echo [1/2] Dang tai thu vien, mat vai phut...
call npm install
if errorlevel 1 goto loi
echo [2/2] Dang tao co so du lieu...
call npm run db:setup
if errorlevel 1 goto loi
echo.
echo Cai dat xong. Bam dup file chay-app.bat de mo app.
pause
exit /b 0
:loi
echo.
echo Co loi. Hay chup man hinh cua so nay gui cho Claude.
pause
exit /b 1
