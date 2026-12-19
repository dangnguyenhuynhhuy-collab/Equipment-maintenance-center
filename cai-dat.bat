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
if exist node_modules (
  echo Xoa ban cai do dang lan truoc...
  rmdir /s /q node_modules
)
echo [1/2] Dang tai thu vien, mat vai phut...
call npm install --no-audit --no-fund --loglevel=error
if not exist "node_modules\.bin\tsx.cmd" goto loicai
if not exist "node_modules\@oac\web" goto loicai
echo [2/2] Dang tao co so du lieu...
call npm run db:setup
if errorlevel 1 goto loi
echo.
echo Cai dat xong. Bam dup file chay-app.bat de mo app.
pause
exit /b 0
:loicai
echo.
echo Windows chan viec cai thu vien (EPERM). Cach sua:
echo  1. Chep ca thu muc nay sang o D, vi du D:\AI-WORKSTATION\equipment-maintenance-center
echo     (thu muc Downloads hay bi phan mem diet virus chan).
echo  2. Chuot phai vao cai-dat.bat, chon "Run as administrator".
pause
exit /b 1
:loi
echo.
echo Co loi. Hay chup man hinh cua so nay gui cho Claude.
pause
exit /b 1
