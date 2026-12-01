@echo off
setlocal
title MCQ Recall launcher
cd /d "%~dp0"

set "PORT=8765"
set "PY="

where py >nul 2>nul && set "PY=py"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY where python3 >nul 2>nul && set "PY=python3"

if not defined PY (
  echo Python 3 was not found on this computer.
  echo.
  echo The local page reader needs Python to serve the app files.
  echo Install Python 3 from https://www.python.org/downloads/ and try again.
  echo.
  pause
  exit /b 1
)

echo Starting the local MCQ Recall server on http://127.0.0.1:%PORT% ...
start "MCQ Recall local server" /min "%PY%" -m http.server %PORT% --bind 127.0.0.1
ping -n 2 127.0.0.1 >nul
start "" "http://127.0.0.1:%PORT%/index.html"

echo.
echo MCQ Recall is open in your browser.
echo Keep the minimized "MCQ Recall local server" window open while you use the app.
echo Close that window when you are finished to stop the local server.
echo.
ping -n 5 127.0.0.1 >nul
exit /b 0
