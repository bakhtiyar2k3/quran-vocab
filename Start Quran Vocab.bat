@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing once, this takes a minute...
  call npm install
)
call npm run desk
pause
