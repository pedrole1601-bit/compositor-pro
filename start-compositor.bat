@echo off
cd /d "%~dp0"
if not exist "dist\server\server\index.js" (
    echo Compile o Compositor Pro com npm run build.
    pause
    exit /b 1
)
curl.exe -fsS http://127.0.0.1:3000/api/health >nul 2>&1
if errorlevel 1 (
    start "Compositor Pro" node dist/server/server/index.js
    timeout /t 2 /nobreak >nul
)
start "" http://127.0.0.1:3000/painel
