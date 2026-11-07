@echo off
setlocal
REM ============================================================
REM  Org Workflow Portal - one-click start (Windows)
REM  Works no matter where you copy this folder, and works
REM  OFFLINE: dependencies come from the bundled "wheels" folder.
REM ============================================================
cd /d "%~dp0"

REM ---- 1. Find Python ------------------------------------------------
set "PY=python"
%PY% --version >nul 2>&1
if errorlevel 1 (
  echo.
  echo *** Python was not found. ***
  echo Install Python 3.9 or newer from https://www.python.org/downloads/
  echo and TICK "Add Python to PATH" on the first screen of the installer.
  echo.
  pause
  exit /b 1
)
for /f "tokens=2" %%v in ('%PY% --version 2^>^&1') do echo Found Python %%v

REM ---- 2. Virtual environment (optional) -----------------------------
set "PYRUN=%PY%"
if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment...
  %PY% -m venv .venv >nul 2>&1
)
if exist ".venv\Scripts\python.exe" (
  set "PYRUN=.venv\Scripts\python.exe"
) else (
  echo [note] Virtual environment not available - using the system Python.
)

REM ---- 3. Dependencies: bundled wheels first, internet second -------
echo Installing dependencies...
set DEPS_OK=0

if exist "wheels" (
  echo   [1/3] installing from the bundled offline packages...
  %PYRUN% -m pip install --no-index --find-links "wheels" -r requirements.txt
  if not errorlevel 1 set DEPS_OK=1
)

if "%DEPS_OK%"=="0" (
  echo   [2/3] installing from the internet ^(PyPI^)...
  %PYRUN% -m pip install -r requirements.txt
  if not errorlevel 1 set DEPS_OK=1
)

if "%DEPS_OK%"=="0" (
  echo   [3/3] retrying into your user profile...
  if exist "wheels" (
    %PYRUN% -m pip install --user --no-index --find-links "wheels" -r requirements.txt
    if not errorlevel 1 set DEPS_OK=1
  )
)
if "%DEPS_OK%"=="0" (
  %PYRUN% -m pip install --user -r requirements.txt
  if not errorlevel 1 set DEPS_OK=1
)

if "%DEPS_OK%"=="0" (
  echo.
  echo *** Could not install the dependencies. ***
  echo.
  echo   This PC looks like it has no internet access, and the bundled
  echo   "wheels" folder did not match this Python version.
  echo.
  echo   Fix it one of these ways:
  echo     1. Make sure the "wheels" folder was copied next to this file.
  echo     2. Ask IT for the web proxy and then run:
  echo            set HTTPS_PROXY=http://proxy.company.com:8080
  echo            set HTTP_PROXY=http://proxy.company.com:8080
  echo        ...and run this file again.
  echo     3. Or point pip at your company's package mirror:
  echo            set PIP_INDEX_URL=https://pypi.company.com/simple
  echo.
  pause
  exit /b 1
)
echo Dependencies ready.

REM ---- 4. First-run setup -------------------------------------------
if not exist ".env" (
  copy .env.example .env >nul
  echo Created .env  ^(edit it to switch to Active Directory login^).
)

if not exist "instance\portal.db" (
  echo Seeding demo users...
  %PYRUN% seed.py
)

REM ---- 5. Run -------------------------------------------------------
set "SHOWPORT=5000"
if not "%PORT%"=="" set "SHOWPORT=%PORT%"
echo.
echo ============================================================
echo   THE PORTAL IS NOW RUNNING IN THIS WINDOW.
echo.
echo   Open your browser at:   http://localhost:%SHOWPORT%
echo                    or at:  http://127.0.0.1:%SHOWPORT%
echo   Other PCs on the LAN use the "Running on http://..." line below.
echo.
echo   KEEP THIS WINDOW OPEN - closing it stops the portal.
echo   Do NOT press CTRL+C (it asks "Terminate batch job?" and
echo   kills the server).
echo.
echo   Demo logins: admin/admin123  manager1/mgr123  empuser/emp123  security1/sec123
echo ============================================================
echo.
%PYRUN% app.py
echo.
echo The server has stopped. If you did not mean to stop it, close this
echo window and run start_windows.bat again.
pause
