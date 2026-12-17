@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto node_missing
where npm >nul 2>nul
if errorlevel 1 goto npm_missing

if not exist "node_modules\vite\bin\vite.js" (
  echo First start: installing dependencies...
  call npm install
  if errorlevel 1 goto install_failed
)

echo Starting Rollform Studio. Keep this window open while using the app.
call npm run start:local
if errorlevel 1 goto start_failed
goto done

:node_missing
echo Node.js is required. Install Node.js 20.19+ or 22.12+, then run this file again.
goto failed

:npm_missing
echo npm was not found. Reinstall Node.js with npm, then run this file again.
goto failed

:install_failed
echo Dependency installation failed. Check your internet connection and try again.
goto failed

:start_failed
echo Rollform Studio did not start. Review the messages above.
goto failed

:failed
pause
exit /b 1

:done
pause
