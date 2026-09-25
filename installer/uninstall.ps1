# =====================================================================
#  ワークフロー型基幹システム (ブラウザ版) のアンインストール
#
#  消すもの : インストール先のファイル一式とショートカット
#  残すもの : データベース (業務データのため、消すかどうかは必ず確認する)
# =====================================================================

[CmdletBinding()]
param(
    # データベースも消す (既定は残す)
    [switch] $RemoveDatabase,

    # 確認せずに進める
    [switch] $Silent
)

$ErrorActionPreference = 'Stop'

$script:AppName = 'ワークフロー型基幹システム (ブラウザ版)'
$script:Root    = $PSScriptRoot

function Write-Title {
    param([string] $Text)
    Write-Host ''
    Write-Host '=====================================================' -ForegroundColor DarkCyan
    Write-Host " $Text" -ForegroundColor Cyan
    Write-Host '=====================================================' -ForegroundColor DarkCyan
}

function Write-Ok    { param([string] $Text) Write-Host "  OK   $Text" -ForegroundColor Green }
function Write-Info  { param([string] $Text) Write-Host "       $Text" -ForegroundColor Gray }
function Write-Warn2 { param([string] $Text) Write-Host "  !    $Text" -ForegroundColor Yellow }

function Confirm-Yes {
    param([string] $Question, [bool] $DefaultYes = $true)

    if ($Silent) { return $DefaultYes }

    $suffix = if ($DefaultYes) { '[Y/n]' } else { '[y/N]' }
    $answer = Read-Host "  $Question $suffix"

    if ([string]::IsNullOrWhiteSpace($answer)) { return $DefaultYes }
    return $answer -match '^(y|yes|は|はい)$'
}

Write-Title "$AppName のアンインストール"

Write-Info "インストール先 : $Root"
Write-Host ''

if (-not (Confirm-Yes 'このフォルダのファイルを削除しますか?' $false)) {
    Write-Info '中止しました。'
    exit 1
}

# ---------------------------------------------------------------- 起動中なら止める
$running = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*$Root*" }

if ($running) {
    Write-Info '起動中のサーバーを止めています ...'
    foreach ($p in $running) {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
    Write-Ok 'サーバーを止めました。'
}

# ---------------------------------------------------------------- ショートカット
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) "$AppName.lnk"
if (Test-Path $desktop) {
    Remove-Item $desktop -Force -ErrorAction SilentlyContinue
    Write-Ok 'デスクトップのショートカットを消しました。'
}

$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'ワークフロー型基幹システム'
if (Test-Path $menu) {
    # C# 版のショートカットが同じフォルダにある場合は、こちらの分だけ消す
    Get-ChildItem -Path $menu -Filter '*ブラウザ版*' -ErrorAction SilentlyContinue |
        Remove-Item -Force -ErrorAction SilentlyContinue

    if (-not (Get-ChildItem -Path $menu -ErrorAction SilentlyContinue)) {
        Remove-Item $menu -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Ok 'スタートメニューのショートカットを消しました。'
}

# ---------------------------------------------------------------- データベース
if ($RemoveDatabase) {
    Write-Host ''
    Write-Warn2 'データベースを消すと、業務データは元に戻せません。'

    if (Confirm-Yes 'それでもデータベースを消しますか?' $false) {
        $setup = Join-Path $Root 'server\src\db-setup.js'

        if (Test-Path $setup) {
            Write-Info 'データベースの一覧を調べています ...'
            Push-Location (Join-Path $Root 'server')
            try { & node src\db-setup.js --status }
            finally { Pop-Location }
        }

        Write-Info '消すデータベースは SQL Server Management Studio などで手で削除してください。'
        Write-Info 'C# 版と同じデータベースを使っているため、このツールでは消しません。'
    }
}
else {
    Write-Info 'データベースは残します (C# 版と共有しているため)。'
}

# ---------------------------------------------------------------- ファイル
Write-Host ''
Write-Info 'ファイルを削除しています ...'

# 自分自身が入っているフォルダは、抜けてから消す
$parent = Split-Path -Parent $Root
$script = @"
Start-Sleep -Milliseconds 800
Remove-Item -LiteralPath '$Root' -Recurse -Force -ErrorAction SilentlyContinue
if (Test-Path '$Root') {
    Write-Host '  !    一部のファイルを消せませんでした : $Root' -ForegroundColor Yellow
} else {
    Write-Host '  OK   ファイルを削除しました。' -ForegroundColor Green
}
Write-Host ''
Write-Host '  アンインストールが終わりました。' -ForegroundColor Cyan
Write-Host ''
Read-Host '  Enter キーで閉じます'
"@

$temp = Join-Path $env:TEMP 'workflow-kikan-web-uninstall.ps1'
[System.IO.File]::WriteAllText($temp, $script, (New-Object System.Text.UTF8Encoding $true))

Start-Process -FilePath 'powershell' `
    -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$temp`"" `
    -WorkingDirectory $parent

Write-Ok '削除を始めました。別のウィンドウで終わります。'
exit 0
