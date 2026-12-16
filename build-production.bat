@echo off
cd /d "%~dp0"
call npm run build
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)
echo Build successful. Start with: npm run start
pause
