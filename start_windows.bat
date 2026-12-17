@echo off
setlocal
cd /d "%~dp0"

if exist "%~dp0node.exe" goto portable_start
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

:portable_start
if not exist "%~dp0dist\index.html" (
  echo Portable package is incomplete: dist\index.html was not found.
  goto failed
)
echo Starting the portable Rollform Studio. Keep this window open while using the app.
"%~dp0node.exe" "%~dp0portable_server.cjs"
if errorlevel 1 goto start_failed
goto done

:node_missing
echo For the source ZIP, install Node.js 20.19+ or 22.12+ from the official site, then run this file again.
start "" "https://nodejs.org/en/download/"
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
