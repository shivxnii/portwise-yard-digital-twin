@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22 or newer from https://nodejs.org then run this again. & pause & exit /b 1)
if not exist node_modules\.bin\concurrently.cmd goto install
if not exist tracker\node_modules goto install
goto start
:install
call npm install || (pause & exit /b 1)
:start
echo.
echo Open http://localhost:8080 on this computer once the server is ready.
echo.
call npm run dev
pause
