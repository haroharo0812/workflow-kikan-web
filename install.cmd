@echo off
setlocal
title ワークフロー型基幹システム (ブラウザ版) インストーラー

cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\install.ps1" %*
set RC=%ERRORLEVEL%

echo.
if "%RC%"=="0" goto :done
if "%RC%"=="1" echo インストールを中止しました。
if "%RC%"=="2" echo 一部の手順が完了していません。上のメッセージを確認してください。

:done
pause
endlocal
exit /b %RC%
