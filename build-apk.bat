@echo off
setlocal
cd /d "%~dp0"
if "%ANDROID_HOME%"=="" (
    if exist "%LOCALAPPDATA%\Android\Sdk" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
)
node scripts\build-and-release.js %*
if errorlevel 1 (
    echo.
    echo Build failed. See errors above.
    pause
    exit /b 1
)
echo.
echo Done!
pause
