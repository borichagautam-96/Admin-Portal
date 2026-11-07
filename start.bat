@echo off
title Corporate Admin Services Portal
setlocal enabledelayedexpansion

echo ================================================================
echo   LARSEN ^& TOUBRO - CORPORATE ADMIN SERVICES PORTAL
echo ================================================================
echo.

REM Detect Python executable
where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    set PY_CMD=python
) else (
    where py >nul 2>nul
    if %ERRORLEVEL% EQU 0 (
        set PY_CMD=py
    ) else (
        echo [ERROR] Python is not found in PATH.
        echo Please install Python 3.10+ from https://www.python.org/ or add it to PATH.
        pause
        exit /b 1
    )
)

echo [INFO] Using Python: %PY_CMD%
%PY_CMD% --version

REM Install/verify dependencies
if exist requirements.txt (
    echo [INFO] Verifying requirements...
    %PY_CMD% -m pip install -r requirements.txt --quiet
)

REM Set default port if not set
if "%PORT%"=="" (
    set PORT=8000
)

echo.
echo ================================================================
echo   Server starting on port %PORT%...
echo   Local Access:     http://localhost:%PORT%
echo   Network Access:   http://[SERVER_IP]:%PORT%
echo ================================================================
echo Press Ctrl+C to stop the server.
echo.

%PY_CMD% -m portal
pause
