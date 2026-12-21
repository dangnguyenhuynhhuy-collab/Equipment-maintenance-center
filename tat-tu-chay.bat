@echo off
REM Bo che do tu chay app khi mo Windows.
powershell -NoProfile -Command "$f=[Environment]::GetFolderPath('Startup')+'\EMC tu chay.lnk'; if (Test-Path $f) { Remove-Item $f; Write-Host 'Da bo tu chay.' } else { Write-Host 'App chua duoc dat tu chay.' }"
pause
