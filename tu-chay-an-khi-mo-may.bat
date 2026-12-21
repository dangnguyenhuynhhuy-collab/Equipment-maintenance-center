@echo off
REM Cho app chay AN (khong co cua so) ngay bay gio va moi khi dang nhap Windows.
REM Thay cho tu-chay-khi-mo-may.bat (chi can dung mot trong hai). Muon bo thi chay tat-tu-chay.bat.
cd /d "%~dp0"
if not exist "chay-an.vbs" (
  echo Khong tim thay chay-an.vbs. Hay dat file nay trong thu muc app.
  pause
  exit /b 1
)
powershell -NoProfile -Command "$f=[Environment]::GetFolderPath('Startup')+'\EMC tu chay.lnk'; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($f); $s.TargetPath=$env:WINDIR+'\System32\wscript.exe'; $s.Arguments=[char]34+'%~dp0chay-an.vbs'+[char]34; $s.WorkingDirectory='%~dp0'; $s.Description='Equipment Maintenance Center (chay an)'; $s.Save(); if (Test-Path $f) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo Khong tao duoc loi tat tu chay. Neu phan mem bao mat chan, hay nho IT ho tro.
  pause
  exit /b 1
)
netstat -ano | findstr LISTENING | findstr /C:":3001 " >nul
if errorlevel 1 (
  wscript "%~dp0chay-an.vbs"
  echo Da bat app chay an.
) else (
  echo App dang chay san. Lan mo may sau app se tu chay an.
)
echo Mo app: http://localhost:5173 ^(doi khoang 20 giay^)
echo Tat app: bam dup dung-app.bat. Bo tu chay: bam dup tat-tu-chay.bat
echo Neu app khong len, xem file app-log.txt trong thu muc app.
pause
