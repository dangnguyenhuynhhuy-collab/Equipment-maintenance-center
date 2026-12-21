@echo off
REM Dung Equipment Maintenance Center dang chay tren may nay (ca khi chay ngam).
cd /d "%~dp0"
set "DADUNG="
for /f "tokens=5" %%p in ('netstat -ano ^| findstr LISTENING ^| findstr /C:":3001 " /C:":5173 "') do (
  taskkill /PID %%p /T /F >nul 2>&1
  set "DADUNG=1"
)
powershell -NoProfile -Command "$d='%~dp0'; Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($d) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
if defined DADUNG (
  echo Da dung app.
) else (
  echo App khong chay.
)
timeout /t 3 >nul
