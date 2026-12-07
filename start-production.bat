@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ============================================================================
REM MetroLMS - Production & Staging Launcher (Waitress + Built Frontend)
REM Default mode: Genuine Production
REM   - Django settings: config.settings.production (DEBUG=False, fail-fast checks)
REM   - Frontend build:  VITE_SHOW_TEST_CARDS=false + cleanliness scan
REM Staging mode (/STAGING):
REM   - Django settings: config.settings.production (DEBUG=False)
REM   - Frontend build:  vite build --mode staging (VITE_SHOW_TEST_CARDS=true)
REM Usage:
REM   start-production.bat [/STAGING] [/CHECKONLY] [/NOBROWSER] [/SKIPBUILD] [/NOPAUSE] [/HELP]
REM ============================================================================

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "BACKEND_DIR=%ROOT_DIR%\backend"
set "FRONTEND_DIR=%ROOT_DIR%\frontend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" set "VENV_PY=%BACKEND_DIR%\.venv\python.exe"
set "WAITRESS_EXE=%BACKEND_DIR%\.venv\Scripts\waitress-serve.exe"

where node >nul 2>&1
if errorlevel 1 (
    for /d %%N in ("%USERPROFILE%\.conda\pkgs\nodejs-*") do (
        if exist "%%~fN\node.exe" set "PATH=%%~fN;!PATH!"
    )
)

set "NO_BROWSER=0"
set "SKIP_BUILD=0"
set "CHECK_ONLY=0"
set "NO_PAUSE=0"
set "MODE_EXPLICIT=0"
set "SHOW_TEST_CARDS=0"
set "RUNTIME_MODE=PRODUCTION"
set "TARGET_SETTINGS=config.settings.production"
set "EXIT_CODE=0"

:parse_args
if "%~1"=="" goto after_args
if /I "%~1"=="/HELP" goto show_help
if /I "%~1"=="-h" goto show_help
if /I "%~1"=="/CHECKONLY" set "CHECK_ONLY=1"
if /I "%~1"=="/NOBROWSER" set "NO_BROWSER=1"
if /I "%~1"=="/SKIPBUILD" set "SKIP_BUILD=1"
if /I "%~1"=="/NOPAUSE" set "NO_PAUSE=1"
if /I "%~1"=="/PROD" (
    set "SHOW_TEST_CARDS=0"
    set "RUNTIME_MODE=PRODUCTION"
    set "MODE_EXPLICIT=1"
)
if /I "%~1"=="/PRODUCTION" (
    set "SHOW_TEST_CARDS=0"
    set "RUNTIME_MODE=PRODUCTION"
    set "MODE_EXPLICIT=1"
)
if /I "%~1"=="/STAGING" (
    set "SHOW_TEST_CARDS=1"
    set "RUNTIME_MODE=STAGING"
    set "MODE_EXPLICIT=1"
)
if /I "%~1"=="/TESTCARDS" (
    set "SHOW_TEST_CARDS=1"
    set "RUNTIME_MODE=STAGING"
    set "MODE_EXPLICIT=1"
)
shift
goto parse_args

:show_help
echo ============================================================================
echo  MetroLMS Production ^& Staging Launcher ^(Waitress + Hardened Settings^)
echo ============================================================================
echo  Usage:
echo    start-production.bat              Interactive menu ^(Choose Production or Staging^)
echo    start-production.bat /PROD        Genuine Production ^(Test Cards OFF^)
echo    start-production.bat /STAGING     Staging Build ^(6 Test Cards ON^)
echo    start-production.bat /CHECKONLY   Validate production settings without starting
echo    start-production.bat /SKIPBUILD   Skip frontend build if dist already exists
echo    start-production.bat /NOBROWSER   Do not open browser automatically
echo    start-production.bat /NOPAUSE     Non-interactive mode ^(defaults to Production^)
echo    start-production.bat /HELP        Show this help
echo ============================================================================
exit /b 0

:after_args
if "%MODE_EXPLICIT%"=="0" if "%CHECK_ONLY%"=="0" if "%NO_PAUSE%"=="0" (
    echo ============================================================================
    echo  MetroLMS Launcher - Choose Launch Mode
    echo ============================================================================
    echo    [1] Production  - Clean build ^(Test Cards OFF^) [Default]
    echo    [2] Staging     - Testing build ^(6 Test Cards ON^)
    echo ============================================================================
    choice /C 12 /N /M "Select mode [1 or 2]: "
    if errorlevel 2 (
        set "SHOW_TEST_CARDS=1"
        set "RUNTIME_MODE=STAGING"
    ) else (
        set "SHOW_TEST_CARDS=0"
        set "RUNTIME_MODE=PRODUCTION"
    )
    echo.
)

echo ============================================================================
echo  MetroLMS Launcher - Mode: %RUNTIME_MODE%
echo  Django Settings: %TARGET_SETTINGS%
echo  Root: "%ROOT_DIR%"
echo ============================================================================

if not exist "%VENV_PY%" (
    echo [ERROR] Python venv not found: "%VENV_PY%"
    set "EXIT_CODE=1"
    goto finish
)
"%VENV_PY%" -c "import waitress" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] waitress is not installed in "%VENV_PY%". Run:
    echo   "%VENV_PY%" -m pip install -r "%BACKEND_DIR%\requirements-prod.txt"
    set "EXIT_CODE=1"
    goto finish
)
if not exist "%BACKEND_DIR%\.env" (
    echo [ERROR] Missing "%BACKEND_DIR%\.env"
    echo         Copy "%BACKEND_DIR%\.env.example" to "%BACKEND_DIR%\.env" and set strong DJANGO_SECRET_KEY.
    set "EXIT_CODE=1"
    goto finish
)

if "%CHECK_ONLY%"=="1" (
    pushd "%BACKEND_DIR%" || (set "EXIT_CODE=1" & goto finish)
    set "DJANGO_SETTINGS_MODULE=%TARGET_SETTINGS%"
    "%VENV_PY%" manage.py check --settings=%TARGET_SETTINGS%
    if errorlevel 1 (
        popd
        echo [ERROR] Django production settings validation failed.
        set "EXIT_CODE=1"
        goto finish
    )
    popd
    echo [OK] Production pre-flight checks passed under %TARGET_SETTINGS%.
    goto finish
)

echo [1/5] Validating Django production settings and SQL Server migrations...
pushd "%BACKEND_DIR%" || (set "EXIT_CODE=1" & goto finish)
set "DJANGO_SETTINGS_MODULE=%TARGET_SETTINGS%"
"%VENV_PY%" manage.py check --settings=%TARGET_SETTINGS%
if errorlevel 1 (
    popd
    echo [ERROR] Production settings check failed. Verify DJANGO_SECRET_KEY, DJANGO_ALLOWED_HOSTS, and SQL Server config.
    set "EXIT_CODE=1"
    goto finish
)
"%VENV_PY%" manage.py migrate --noinput --settings=%TARGET_SETTINGS%
if errorlevel 1 (
    popd
    echo [ERROR] Database migration failed. Ensure SQL Server is running.
    set "EXIT_CODE=1"
    goto finish
)
echo [2/5] Collecting Django static assets for WhiteNoise...
"%VENV_PY%" manage.py collectstatic --noinput --settings=%TARGET_SETTINGS%
if errorlevel 1 (
    popd
    echo [ERROR] collectstatic failed.
    set "EXIT_CODE=1"
    goto finish
)
popd

echo [3/5] Stopping any old processes on ports 8000 and 4173...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":8000 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":4173 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1

if "%SKIP_BUILD%"=="1" if exist "%FRONTEND_DIR%\dist\index.html" goto after_build

:do_build
echo [4/5] Building minified frontend ^(no source maps^)...
pushd "%FRONTEND_DIR%" || (set "EXIT_CODE=1" & goto finish)
if not exist "%FRONTEND_DIR%\node_modules" call npm install
if "%SHOW_TEST_CARDS%"=="1" (
    echo [INFO] STAGING mode explicitly requested: Test Cards enabled ^(VITE_SHOW_TEST_CARDS=true^).
    set "VITE_SHOW_TEST_CARDS=true"
    call npx vite build --mode staging
) else (
    echo [INFO] PRODUCTION mode: Test Cards strictly excluded ^(VITE_SHOW_TEST_CARDS=false^).
    set "VITE_SHOW_TEST_CARDS=false"
    call npx vite build
)
if errorlevel 1 (
    popd
    echo [ERROR] Frontend build failed.
    set "EXIT_CODE=1"
    goto finish
)
popd

if "%SHOW_TEST_CARDS%"=="0" (
    echo [4/5] Running production bundle cleanliness verification...
    node "%ROOT_DIR%\scripts\verify-production-cleanliness.mjs" "%FRONTEND_DIR%\dist"
    if errorlevel 1 (
        echo [ERROR] Production cleanliness verification failed. Refusing to start.
        set "EXIT_CODE=1"
        goto finish
    )
)

:after_build
set "EFFECTIVE_CSRF_ORIGINS="
for /f "usebackq delims=" %%C in (`powershell -NoProfile -Command "$base = @(); if (Test-Path '%BACKEND_DIR%\.env') { $line = Get-Content '%BACKEND_DIR%\.env' | Where-Object { $_ -match '^\s*CSRF_TRUSTED_ORIGINS\s*=' } | Select-Object -First 1; if ($line) { $base = ($line -split '=',2)[1].Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ } } }; ($base | Select-Object -Unique) -join ','" 2^>nul`) do set "EFFECTIVE_CSRF_ORIGINS=%%C"

echo [5/5] Launching Waitress WSGI Backend on http://127.0.0.1:8000 ^(%TARGET_SETTINGS%^)...
if defined EFFECTIVE_CSRF_ORIGINS (
    start "MetroLMS Backend - Waitress (%RUNTIME_MODE%)" cmd /k "cd /d "%BACKEND_DIR%" && set "DJANGO_SETTINGS_MODULE=%TARGET_SETTINGS%" && set "CSRF_TRUSTED_ORIGINS=!EFFECTIVE_CSRF_ORIGINS!" && "%VENV_PY%" -m waitress --host=127.0.0.1 --port=8000 --threads=16 --connection-limit=256 --backlog=2048 --max-request-body-size=2254857830 --channel-timeout=600 --ident=MetroLMS config.wsgi:application"
) else (
    start "MetroLMS Backend - Waitress (%RUNTIME_MODE%)" cmd /k "cd /d "%BACKEND_DIR%" && set "DJANGO_SETTINGS_MODULE=%TARGET_SETTINGS%" && "%VENV_PY%" -m waitress --host=127.0.0.1 --port=8000 --threads=16 --connection-limit=256 --backlog=2048 --max-request-body-size=2254857830 --channel-timeout=600 --ident=MetroLMS config.wsgi:application"
)

echo [5/5] Launching Built Frontend Preview on http://localhost:4173 ...
start "MetroLMS Frontend - %RUNTIME_MODE% Build" cmd /k "cd /d "%FRONTEND_DIR%" && npm run preview -- --host 0.0.0.0 --port 4173"

if "%NO_BROWSER%"=="0" (
    timeout /t 3 /nobreak >nul
    start "" "http://localhost:4173"
)

echo.
echo [OK] MetroLMS ^(%RUNTIME_MODE%^) is running!
echo      Frontend ^(Minified/Hashed^): http://localhost:4173
echo      Backend  ^(Waitress WSGI^):   http://127.0.0.1:8000/api/

:finish
echo.
echo ============================================================================
if "%EXIT_CODE%"=="0" (
    echo   RESULT: SUCCESS
) else (
    echo   RESULT: FAILURE - Review the error messages above.
)
echo ============================================================================
if "%NO_PAUSE%"=="0" pause
exit /b %EXIT_CODE%
