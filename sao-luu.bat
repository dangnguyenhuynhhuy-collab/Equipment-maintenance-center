@echo off
REM Sao luu du lieu Equipment Maintenance Center (thu muc server\data: co so du lieu + anh) len OneDrive.
REM Hay TAT app (cua so den chay-app.bat) truoc khi sao luu de du lieu khong bi hong.
cd /d "%~dp0"
netstat -ano | findstr LISTENING | findstr /C:":3001 " >nul
if not errorlevel 1 (
  echo App dang chay. Hay tat app truoc ^(dong cua so app hoac bam dup dung-app.bat^), sau do chay lai file nay.
  pause
  exit /b 1
)
if not exist "server\data" (
  echo Khong tim thay thu muc server\data. Hay dat file nay trong thu muc app.
  pause
  exit /b 1
)
set "DICH=%OneDriveCommercial%"
if "%DICH%"=="" set "DICH=%OneDrive%"
if "%DICH%"=="" (
  echo May nay chua dang nhap OneDrive. Hay dang nhap OneDrive roi chay lai.
  pause
  exit /b 1
)
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set "NGAY=%%i"
set "THUMUC=%DICH%\EMC-sao-luu\%NGAY%"
echo Dang sao luu vao: %THUMUC%
robocopy "server\data" "%THUMUC%\data" /E /R:2 /W:2 /NFL /NDL /NJH /NP
if errorlevel 8 (
  echo Sao luu bi loi. Hay chup man hinh cua so nay gui cho Claude.
  pause
  exit /b 1
)
echo.
echo Sao luu xong. Ban sao nam trong OneDrive, thu muc EMC-sao-luu\%NGAY%.
echo Muon khoi phuc: tat app, chep thu muc data trong ban sao de vao server\data.
pause
exit /b 0
