@echo off
setlocal
title ワークフロー型基幹システム (ブラウザ版)

cd /d "%~dp0"

echo =====================================================
echo  ワークフロー型基幹システム (ブラウザ版)
echo =====================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :nonode

if not exist "server\node_modules" goto :install
if not exist "web\node_modules" goto :install
goto :build

:install
echo  必要な部品を取得しています (初回だけ数分かかります) ...
echo.
pushd server
call npm install --no-fund --no-audit
popd
pushd web
call npm install --no-fund --no-audit
popd
echo.

:build
if exist "web\dist\index.html" goto :run
echo  画面を組み立てています ...
pushd web
call npm run build
popd
echo.

:run
echo  サーバーを起動します。ブラウザで http://localhost:5180/ を開いてください。
echo  終了するにはこのウィンドウで Ctrl+C を押してください。
echo.
cd server
node src\index.js

endlocal
exit /b 0

:nonode
echo  [エラー] Node.js が見つかりません。
echo           https://nodejs.org/ から LTS 版を入れてください (22 以上)。
echo.
pause
endlocal
exit /b 1
