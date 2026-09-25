@echo off
setlocal
REM ============================================================
REM  SQL Server 2022 Express Silent Setup  (Run as Administrator)
REM  Workflow-driven Core Business System (Browser edition)
REM
REM    Instance   : SQLEXPRESS
REM    Auth       : Windows authentication (current user -> sysadmin)
REM    Collation  : Japanese_CI_AS
REM    TCP/IP     : enabled
REM
REM  Log : %~dp0_setup\install.log
REM ============================================================

set "WORK=%~dp0_setup"
set "LOG=%WORK%\install.log"
set "SSEI=%WORK%\SQL2022-SSEI-Expr.exe"
set "MEDIA=%WORK%\media"
set "EXTRACT=%WORK%\extract"
set "SSEI_URL=https://download.microsoft.com/download/5/1/4/5145fe04-4d30-4b85-b0d1-39533663a2f1/SQL2022-SSEI-Expr.exe"

if not exist "%WORK%" mkdir "%WORK%"
echo ==== %DATE% %TIME% SQL Server 2022 Express setup ==== >> "%LOG%"

net session >nul 2>&1
if errorlevel 1 goto :notadmin

sc query MSSQL$SQLEXPRESS >nul 2>&1
if not errorlevel 1 goto :postconfig

:step1
if exist "%SSEI%" goto :step2
echo [1/4] Downloading bootstrapper ...
echo [1/4] downloading SSEI >> "%LOG%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '%SSEI_URL%' -OutFile '%SSEI%' -UseBasicParsing" >> "%LOG%" 2>&1
if errorlevel 1 goto :fail

:step2
call :findmedia
if defined MEDIAEXE goto :step3
echo [2/4] Downloading installation media (about 280MB) ...
echo [2/4] downloading media >> "%LOG%"
"%SSEI%" /ACTION=Download /MEDIAPATH="%MEDIA%" /MEDIATYPE=Core /QUIET /HIDEPROGRESSBAR >> "%LOG%" 2>&1
call :findmedia
if not defined MEDIAEXE goto :fail

:step3
if exist "%EXTRACT%\setup.exe" goto :step4
echo [3/4] Extracting media ...
echo [3/4] extracting: %MEDIAEXE% >> "%LOG%"
"%MEDIAEXE%" /Q /X:"%EXTRACT%" >> "%LOG%" 2>&1
if not exist "%EXTRACT%\setup.exe" goto :fail

:step4
echo [4/4] Installing SQL Server 2022 Express (this takes several minutes) ...
echo [4/4] running setup >> "%LOG%"
"%EXTRACT%\setup.exe" /Q /ACTION=Install /FEATURES=SQLEngine /INSTANCENAME=SQLEXPRESS /INSTANCEID=SQLEXPRESS /SQLSVCACCOUNT="NT AUTHORITY\NETWORK SERVICE" /SQLSVCSTARTUPTYPE=Automatic /SQLSYSADMINACCOUNTS="BUILTIN\Administrators" "%USERDOMAIN%\%USERNAME%" /SQLCOLLATION=Japanese_CI_AS /TCPENABLED=1 /NPENABLED=1 /BROWSERSVCSTARTUPTYPE=Automatic /UPDATEENABLED=0 /IACCEPTSQLSERVERLICENSETERMS >> "%LOG%" 2>&1
set RC=%ERRORLEVEL%
echo setup exit code = %RC% >> "%LOG%"
if "%RC%"=="0" goto :postconfig
if "%RC%"=="3010" goto :postconfig
goto :fail

:postconfig
echo Starting services ...
sc config MSSQL$SQLEXPRESS start= auto >> "%LOG%" 2>&1
net start MSSQL$SQLEXPRESS >> "%LOG%" 2>&1
sc config SQLBrowser start= auto >> "%LOG%" 2>&1
net start SQLBrowser >> "%LOG%" 2>&1
echo.
echo =====================================================
echo  Done.
echo  Instance   : %COMPUTERNAME%\SQLEXPRESS
echo  Connection : Server=.\SQLEXPRESS;Integrated Security=true
echo  Log        : %LOG%
echo =====================================================
echo RESULT=OK >> "%LOG%"
timeout /t 15 >nul
endlocal
exit /b 0

:findmedia
set "MEDIAEXE="
if not exist "%MEDIA%" exit /b 0
for %%F in ("%MEDIA%\SQLEXPR*_x64_*.exe") do set "MEDIAEXE=%%~fF"
exit /b 0

:notadmin
echo [ERROR] Please run this script as Administrator.
echo RESULT=NOT_ADMIN >> "%LOG%"
timeout /t 20 >nul
endlocal
exit /b 740

:fail
echo.
echo [ERROR] Setup failed. See the log:
echo         %LOG%
echo RESULT=FAILED >> "%LOG%"
timeout /t 30 >nul
endlocal
exit /b 1
