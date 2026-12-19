@echo off
setlocal
cd /d "%~dp0"

call :check_node
if not errorlevel 1 goto install_dependencies

where winget >nul 2>nul
if errorlevel 1 (
  echo A supported Node.js version was not found, and Windows Package Manager ^(winget^) is unavailable.
  echo Install or update App Installer from the Microsoft Store, then run Install.bat again.
  echo Alternatively, install Node.js 24 or newer from https://nodejs.org/ and retry.
  goto failed
)

echo Installing the Node.js LTS release and npm...
call winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-source-agreements --accept-package-agreements --force
if errorlevel 1 (
  echo Could not install Node.js with winget. Check your internet connection and approve any Windows prompts.
  goto failed
)

rem Make the standard MSI install locations available to this process immediately.
set "PATH=%ProgramFiles%\nodejs;%ProgramFiles(x86)%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%APPDATA%\npm;%PATH%"
call :check_node
if errorlevel 1 (
  echo Node.js installation completed, but a supported node/npm could not be found in this terminal.
  echo Close this window, open a new one, and run Install.bat again.
  goto failed
)

:install_dependencies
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

:check_node
where node >nul 2>nul
if errorlevel 1 exit /b 1

where npm >nul 2>nul
if errorlevel 1 exit /b 1

for /f "tokens=1 delims=." %%N in ('npm --version') do set "NPM_MAJOR=%%N"
if not defined NPM_MAJOR exit /b 1
if %NPM_MAJOR% LSS 10 exit /b 1

node -e "const [major,minor]=process.versions.node.split('.').map(Number);if(!((major===22&&minor>=13)||(major===23&&minor>=5)||major>=24)){console.error('Lokos requires Node.js 22.13+, 23.5+, or 24+. Detected '+process.versions.node);process.exit(1)}"
if errorlevel 1 exit /b 1
exit /b 0

:failed
echo.
echo Setup failed. Check the messages above, fix the issue, and run Install.bat again.
if /i not "%~1"=="--no-pause" pause
exit /b 1
