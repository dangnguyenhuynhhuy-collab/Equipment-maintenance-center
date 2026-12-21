@echo off
REM Cho app tu chay (cua so thu nho duoi thanh tac vu) moi khi dang nhap Windows.
REM Chi tao mot loi tat trong thu muc Startup cua tai khoan nay. Muon bo thi chay tat-tu-chay.bat.
cd /d "%~dp0"
if not exist "chay-ngam.bat" (
  echo Khong tim thay chay-ngam.bat. Hay dat file nay trong thu muc app.
  pause
  exit /b 1
)
powershell -NoProfile -Command "$f=[Environment]::GetFolderPath('Startup')+'\EMC tu chay.lnk'; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($f); $s.TargetPath='%~dp0chay-ngam.bat'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Description='Equipment Maintenance Center'; $s.Save(); if (Test-Path $f) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo Khong tao duoc loi tat tu chay. Neu phan mem bao mat chan, hay nho IT ho tro.
  pause
  exit /b 1
)
echo Da xong. Tu lan mo may sau, app se tu chay trong cua so thu nho duoi thanh tac vu.
echo Muon bo tu chay: bam dup tat-tu-chay.bat
pause
