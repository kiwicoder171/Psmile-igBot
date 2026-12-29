@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

if "%HOST%"=="" set "HOST=127.0.0.1"
if "%PORT%"=="" set "PORT=4180"
set "URL=http://%HOST%:%PORT%"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Run setup-windows.bat first.
  pause
  exit /b 1
)

for /f "delims=" %%o in ('node -e "const [maj,min]=process.versions.node.split('.').map(Number);process.stdout.write((maj>22||(maj===22&&min>=13))?'1':'0')"') do set "NODE_OK=%%o"
if not "%NODE_OK%"=="1" (
  echo [ERROR] Node.js 22.13+ is required. Run setup-windows.bat after upgrading Node.js.
  pause
  exit /b 1
)

if not exist "server\dist\index.js" (
  echo [ERROR] Server is not built yet. Please run setup-windows.bat first.
  pause
  exit /b 1
)

if not exist "web\dist" (
  echo [ERROR] Web cockpit is not built yet. Please run setup-windows.bat first.
  pause
  exit /b 1
)

echo Starting Psmile IG CF Drop Bot at %URL% ...
echo Keep this window open while using the cockpit. Press Ctrl+C to stop.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul & start \"\" \"%URL%\""
node server\dist\index.js
if errorlevel 1 (
  echo.
  echo [ERROR] Server stopped with an error.
  pause
  exit /b 1
)
exit /b 0
