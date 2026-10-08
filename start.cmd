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

where node >nul 2>&1
if errorlevel 1 goto :nonode

rem 既に起動していたら二重に立ち上げず、ブラウザだけ開く
rem (node を重ねて起動しても後から起動した方が EADDRINUSE で落ちるだけなので)
powershell -NoProfile -Command "try{ Invoke-WebRequest http://localhost:5180/ -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 }catch{ exit 1 }" >nul 2>&1
if not errorlevel 1 goto :already

if not exist "server\node_modules" goto :install
if not exist "web\node_modules" goto :install
goto :build

:install
echo [1/3] 必要な部品を取得しています (初回だけ時間がかかります) ...
pushd server
call npm install --no-fund --no-audit
set RC=%errorlevel%
popd
if not "%RC%"=="0" goto :installfail
pushd web
call npm install --no-fund --no-audit
set RC=%errorlevel%
popd
if not "%RC%"=="0" goto :installfail
echo.

:build
if exist "web\dist\index.html" goto :run
echo [2/3] 画面を組み立てています ...
pushd web
call npm run build
set RC=%errorlevel%
popd
if not "%RC%"=="0" goto :buildfail
echo.

:run
echo [3/3] サーバーを起動します (止めるときはこの画面で Ctrl+C)...
echo.
rem サーバーが応じるようになってからブラウザを開く。
rem すぐ開くと「接続できません」が出て、利用者が自分で再読み込みすることになる。
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 60;$i++){try{Invoke-WebRequest http://localhost:5180/ -UseBasicParsing -TimeoutSec 2 | Out-Null; break}catch{Start-Sleep 1}}; Start-Process http://localhost:5180/"
cd server
node src\index.js
endlocal
exit /b 0

:already
echo  既に起動しています。ブラウザで http://localhost:5180/ を開きます。
start "" http://localhost:5180/
endlocal
exit /b 0

:nonode
echo  [エラー] Node.js が見つかりません。
echo           https://nodejs.org/ から LTS 版を入れてください (22 以上)。
echo.
pause
endlocal
exit /b 1

:installfail
echo.
echo  [エラー] 部品の取得 (npm install) に失敗しました。
echo           ネットワークにつながっているかを確認してください。
echo.
pause
endlocal
exit /b 1

:buildfail
echo.
echo  [エラー] 画面の組み立て (npm run build) に失敗しました。
echo.
pause
endlocal
exit /b 1
