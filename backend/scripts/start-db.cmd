@echo off
set "STARTED_DB="
set "PATH=%ProgramFiles%\PostgreSQL\18\bin;%PATH%"
pg_isready -q -h 127.0.0.1 -p 55437 -U krik -d postgres -t 2
if errorlevel 3 exit /b 1
if not errorlevel 1 exit /b 0
if not errorlevel 2 goto waitready
pg_ctl -D .local/data status >nul 2>&1
if not errorlevel 1 goto waitready

for /f %%i in ('node -p "crypto.randomUUID()"') do set "DB_LOG=.local\postgres-%%i.log"
if not defined DB_LOG exit /b 1
echo Starting PostgreSQL. Log file is %DB_LOG%
pg_ctl -D .local/data -l "%DB_LOG%" -w -t 30 start
if errorlevel 1 exit /b 1
set "STARTED_DB=1"
exit /b 0

:waitready
echo Waiting for the existing PostgreSQL server...
for /L %%i in (1,1,15) do (
  ping -n 2 127.0.0.1 >nul
  pg_isready -q -h 127.0.0.1 -p 55437 -U krik -d postgres -t 1
  if not errorlevel 1 exit /b 0
)
echo PostgreSQL did not become ready on port 55437. Check the latest log in .local.
exit /b 1
