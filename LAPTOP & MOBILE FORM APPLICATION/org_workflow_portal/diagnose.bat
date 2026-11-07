@echo off
setlocal
cd /d "%~dp0"
echo ============================================================
echo   Org Workflow Portal - connection check
echo   (run this if the browser says "This site can't be reached")
echo ============================================================
echo.

echo [1] Python
python --version
if errorlevel 1 echo     NOT FOUND - install Python 3.9+ and tick "Add Python to PATH"
echo.

echo [2] Is anything listening on port 5000 ?
netstat -ano | findstr ":5000" | findstr LISTENING
echo     ^(a line above = something IS listening on 5000^)
echo.

echo [3] Direct HTTP test - bypasses the browser and any proxy
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:5000/login; Write-Host ('    OK  - the portal answered with HTTP ' + $r.StatusCode) } catch { Write-Host '    FAILED - nothing answered on 127.0.0.1:5000' }"
echo.

echo [4] Addresses you can type in the browser
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do for /f "tokens=* delims= " %%b in ("%%a") do echo     http://%%b:5000
echo     http://127.0.0.1:5000
echo     http://localhost:5000
echo.

echo ------------------------------------------------------------
echo   HOW TO READ THIS
echo.
echo   Step 3 OK  + browser fails   = browser / proxy problem.
echo        Try http://localhost:5000 first. If that still fails,
echo        ask IT to add 127.0.0.1 and localhost to the proxy
echo        bypass list, or in the PC settings:
echo          Internet Options - Connections - LAN settings
echo          - Advanced - Exceptions: add   127.0.0.1;localhost
echo.
echo   Step 3 FAIL + step 2 empty   = the server is NOT running.
echo        Run start_windows.bat and LEAVE THAT WINDOW OPEN.
echo        Never press Ctrl+C in it.
echo.
echo   Step 3 FAIL + step 2 shows   = firewall / antivirus is
echo        blocking python.exe. Allow it, or get IT to open
echo        inbound TCP port 5000.
echo ------------------------------------------------------------
echo.
pause
