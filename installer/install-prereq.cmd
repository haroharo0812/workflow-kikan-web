@echo off
setlocal
title ワークフロー型基幹システム (ブラウザ版) ミドルウェアの事前導入

net session >nul 2>&1
if errorlevel 1 goto :notadmin

cd /d "%~dp0.."

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-prereq.ps1" %*
set RC=%ERRORLEVEL%

echo.
pause
endlocal
exit /b %RC%

:notadmin
echo.
echo このスクリプトは管理者として実行してください。
echo install-prereq.cmd を右クリック ―― [管理者として実行]
echo.
pause
endlocal
exit /b 740
