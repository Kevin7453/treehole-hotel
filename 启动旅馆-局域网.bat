@echo off
setlocal
cd /d "%~dp0"

if not exist "data" mkdir "data"
set HOST=0.0.0.0
set PORT=3000

where node >nul 2>nul
if not errorlevel 1 goto :run

if exist "C:\Users\PC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" (
  echo Starting Tree Hollow Inn in LAN mode...
  start "" /min cmd /c "timeout /t 2 >nul & explorer http://127.0.0.1:3000/"
  "C:\Users\PC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" server.js
  goto :done
)

echo Node.js 24 or newer is required.
echo Install Node.js, or add node.exe to PATH.
pause
exit /b 1

:run
echo Starting Tree Hollow Inn in LAN mode...
start "" /min cmd /c "timeout /t 2 >nul & explorer http://127.0.0.1:3000/"
node server.js

:done
pause
