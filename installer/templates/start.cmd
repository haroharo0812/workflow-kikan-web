@echo off
setlocal
rem この端末の既定が UTF-8 でも cp932 でも同じように読めるようにする
chcp 65001 >nul
title ワークフロー型基幹システム (ブラウザ版)

cd /d "%~dp0"

echo =====================================================
echo  ワークフロー型基幹システム (ブラウザ版 / React + Node.js)
echo  http://localhost:5180/
echo =====================================================
echo.

rem Node.js はこのフォルダに同梱したものを使う (PC に入っていなくてよい)
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" goto :nonode

rem 既に起動していたら二重に立ち上げず、ブラウザだけ開く
powershell -NoProfile -Command "try{ Invoke-WebRequest http://localhost:5180/ -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 }catch{ exit 1 }" >nul 2>&1
if not errorlevel 1 goto :already

echo サーバーを起動します。使い終わったらこの画面を閉じてください (Ctrl+C でも止まります)。
echo.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 60;$i++){try{Invoke-WebRequest http://localhost:5180/ -UseBasicParsing -TimeoutSec 2 | Out-Null; break}catch{Start-Sleep 1}}; Start-Process http://localhost:5180/"
cd server
"%NODE%" src\index.js
if errorlevel 1 goto :fail
endlocal
exit /b 0

:already
echo  既に起動しています。ブラウザで http://localhost:5180/ を開きます。
start "" http://localhost:5180/
endlocal
exit /b 0

:nonode
echo  [エラー] 同梱の Node.js (node\node.exe) が見つかりません。セットアップをやり直してください。
pause
endlocal
exit /b 1

:fail
echo.
echo  [エラー] サーバーが止まりました。上のメッセージを確認してください。
echo          「ODBC Driver」の文字があれば、ODBC Driver 18 for SQL Server を入れてください。
pause
endlocal
exit /b 1
