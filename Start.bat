@echo off
setlocal
cd /d "%~dp0"

node -e "const fs=require('fs');try{if(!fs.existsSync(require('electron')))process.exit(1)}catch(e){process.exit(1)}" >nul 2>nul
if errorlevel 1 (
  echo Electron is not installed yet. Running setup...
  call "%~dp0Install.bat" --no-pause
  if errorlevel 1 (
    echo.
    echo Lokos setup did not complete. Resolve the error and run Install.bat.
    pause
    exit /b 1
  )
)

call npm run dev
exit /b %errorlevel%