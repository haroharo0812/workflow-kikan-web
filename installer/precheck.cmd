@echo off
setlocal
title ワークフロー型基幹システム (ブラウザ版) 構築前の確認

cd /d "%~dp0.."

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0precheck.ps1" %*
set RC=%ERRORLEVEL%

echo.
if "%RC%"=="0" echo このまま install.cmd を実行できます。
if not "%RC%"=="0" echo 足りないものがあります。上の表の「対処」をご覧ください。

echo.
pause
endlocal
exit /b %RC%
