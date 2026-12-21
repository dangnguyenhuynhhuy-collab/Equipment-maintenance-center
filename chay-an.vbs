' Chay Equipment Maintenance Center an hoan toan (khong co cua so).
' Thong bao cua app ghi vao app-log.txt trong thu muc app. Tat app: bam dup dung-app.bat
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = dir
sh.Run "cmd /c """"" & dir & "\chay-ngam.bat"" an > """ & dir & "\app-log.txt"" 2>&1""", 0, False
