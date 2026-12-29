@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ==========================================
echo   Psmile IG CF Drop Bot - Windows Setup
echo ==========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed.
  echo Please install Node.js LTS ^(v22.13 or newer^) from: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -p "process.versions.node"') do set "NODE_VERSION=%%v"
for /f "delims=" %%o in ('node -e "const [maj,min]=process.versions.node.split('.').map(Number);process.stdout.write((maj>22||(maj===22&&min>=13))?'1':'0')"') do set "NODE_OK=%%o"

if not "%NODE_OK%"=="1" (
  echo [ERROR] Node.js v%NODE_VERSION% is too old. Version 22.13+ is required for built-in node:sqlite.
  echo Please upgrade Node.js from: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

echo [OK] Detected Node.js v%NODE_VERSION%
echo.

echo [1/5] Installing packages/core dependencies...
call npm --prefix packages/core install
if errorlevel 1 goto :fail

echo [2/5] Building @psmile/core...
call npm --prefix packages/core run build
if errorlevel 1 goto :fail

echo [3/5] Installing server dependencies...
call npm --prefix server install
if errorlevel 1 goto :fail

echo [4/5] Installing Playwright Chromium browser...
pushd server
call npx playwright install chromium
set "PW_ERR=!errorlevel!"
popd
if not "!PW_ERR!"=="0" goto :fail

echo [5/5] Installing web dependencies and building cockpit...
call npm --prefix web install
if errorlevel 1 goto :fail
call npm --prefix server run build
if errorlevel 1 goto :fail
call npm --prefix web run build
if errorlevel 1 goto :fail

echo.
echo ==========================================
echo   Setup complete!
echo   Double-click start-windows.bat to launch.
echo ==========================================
echo.
pause
exit /b 0

:fail
echo.
echo [ERROR] Setup failed. See the output above for details.
pause
exit /b 1
