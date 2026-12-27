@echo off
setlocal
cd /d "%~dp0"
if not exist dist\index.html (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
call backend\scripts\start-db.cmd
if errorlevel 1 goto failed
echo Once the server is listening, open http://127.0.0.1:3000/
node --env-file=.env backend\src\server.js
set "RESULT=%ERRORLEVEL%"
if defined STARTED_DB pg_ctl -D .local/data stop -m fast
if "%RESULT%"=="0" exit /b 0
:failed
echo Krikbuzz stopped. Check the error above.
pause
exit /b 1
