@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo Care2000 DHA Terminology Mapper v2 - First Run Setup
echo ============================================================
echo.
echo IMPORTANT:
echo 1. CARE.DHA_TERM_CONCEPT must already exist.
echo 2. Run sql\01_oracle_dha_extension.sql before using mapping/import.
echo 3. Create least-privilege Oracle service accounts and apply the grants.
echo.

if not exist .env (
  copy .env.example .env >nul
  echo Created .env from .env.example.
  echo EDIT .env with PostgreSQL, JWT, reporting service and import directory values.
  pause
  exit /b 1
)

if not exist reporting-service\.env (
  copy reporting-service\.env.example reporting-service\.env >nul
  echo Created reporting-service\.env from example.
  echo EDIT reporting-service\.env with Oracle service-account details.
  pause
  exit /b 1
)

echo Installing main dependencies...
call npm install
if errorlevel 1 goto :fail

echo Generating Prisma client...
call npx prisma generate
if errorlevel 1 goto :fail

echo Creating/updating PostgreSQL application schema...
call npx prisma migrate deploy
if errorlevel 1 goto :fail

echo Seeding roles and permissions...
call npm run seed
if errorlevel 1 goto :fail

echo Installing reporting-service dependencies...
pushd reporting-service
call npm install
if errorlevel 1 (popd & goto :fail)
popd

echo.
echo SETUP COMPLETE.
echo.
echo Next:
echo   1. Provision the first admin (LDAP or local UAT account).
echo      Example local UAT command:
echo      npm run provision:user -- dhaadmin "DHA Administrator" ADMIN - "<STRONG_PASSWORD>"
echo   2. Run: build-production.bat
echo   3. Start reporting service: run-reporting.bat
echo   4. Start dashboard: run-app.bat
echo   5. Log in as an authorized admin and use Terminology Import.
echo.
pause
exit /b 0

:fail
echo.
echo SETUP FAILED. Review the error above.
pause
exit /b 1
