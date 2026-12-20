@echo off
setlocal
cd /d "%~dp0"
where pwsh >nul 2>nul || (
    echo PowerShell 7.2 or later is required. Install it from https://aka.ms/powershell and run this again.
    pause
    exit /b 1
)
pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0Import-__SOURCE____THINGID__.ps1"
echo.
pause
