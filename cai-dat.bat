@echo off
REM Cai dat Equipment Maintenance Center lan dau (can mang internet).
REM Moi phan (goc, server, web) cai rieng, khong tao lien ket thu muc.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Chua co Node.js tren may. Dang mo trang tai Node.js, hay cai ban LTS roi chay lai file nay.
  start "" https://nodejs.org/
  pause
  exit /b 1
)
for %%D in (node_modules server\node_modules web\node_modules) do (
  if exist "%%D" (
    echo Xoa ban cai do dang lan truoc: %%D
    rmdir /s /q "%%D"
  )
)
echo [1/4] Cai cong cu chay app...
call npm install --no-audit --no-fund --loglevel=error
echo [2/4] Cai phan server, mat vai phut...
call npm install --prefix server --no-audit --no-fund --loglevel=error
echo [3/4] Cai phan giao dien, mat vai phut...
call npm install --prefix web --no-audit --no-fund --loglevel=error
if not exist "node_modules\.bin\concurrently.cmd" goto loicai
if not exist "server\node_modules\.bin\tsx.cmd" goto loicai
if not exist "web\node_modules\.bin\vite.cmd" goto loicai
echo [4/4] Dang tao co so du lieu...
call npm run db:setup
if errorlevel 1 goto loi
echo.
echo Cai dat xong. Bam dup file chay-app.bat de mo app.
pause
exit /b 0
:loicai
echo.
echo Cai thu vien chua xong. Kiem tra mang internet roi chay lai file nay.
echo Neu van loi, hay chup man hinh cua so nay gui cho Claude.
pause
exit /b 1
:loi
echo.
echo Co loi. Hay chup man hinh cua so nay gui cho Claude.
pause
exit /b 1
