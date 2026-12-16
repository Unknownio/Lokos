@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.13+, 23.5+, or 24+ is required. Install a supported version, then run this file again.
  goto failed
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm was not found. Reinstall Node.js with npm included, then run this file again.
  goto failed
)

for /f "tokens=1 delims=." %%N in ('npm --version') do set "NPM_MAJOR=%%N"
if not defined NPM_MAJOR (
  echo Could not determine the npm version.
  goto failed
)
if %NPM_MAJOR% LSS 10 (
  echo Lokos requires npm 10 or newer. Detected npm %NPM_MAJOR%.
  goto failed
)

node -e "const [major,minor]=process.versions.node.split('.').map(Number);if(!((major===22&&minor>=13)||(major===23&&minor>=5)||major>=24)){console.error('Lokos requires Node.js 22.13+, 23.5+, or 24+. Detected '+process.versions.node);process.exit(1)}"
if errorlevel 1 goto failed

echo Installing project dependencies...
call npm install --ignore-scripts=false
if errorlevel 1 goto failed

if not exist "node_modules\electron\install.js" (
  echo Electron did not install with the project dependencies.
  goto failed
)

echo Ensuring the Electron runtime is installed...
call node "node_modules\electron\install.js"
if errorlevel 1 goto failed

node -e "const fs=require('fs');const p=require('electron');if(!fs.existsSync(p)){console.error('Electron runtime is missing: '+p);process.exit(1)}console.log('Electron runtime ready: '+p)"
if errorlevel 1 goto failed

echo.
echo Setup completed successfully. Run Start.bat to launch Lokos.
if /i not "%~1"=="--no-pause" pause
exit /b 0

:failed
echo.
echo Setup failed. Check the messages above, fix the issue, and run Install.bat again.
if /i not "%~1"=="--no-pause" pause
exit /b 1
