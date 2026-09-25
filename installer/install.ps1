# =====================================================================
#  ワークフロー型基幹システム (ブラウザ版) インストーラー
#
#  やること
#    1. Node.js と ODBC ドライバーの確認
#    2. インストール先へのコピー (既定は %LOCALAPPDATA% 配下)
#    3. 部品の取得 (npm install) と画面の組み立て (npm run build)
#    4. SQL Server の確認とデータベースの作成
#    5. デスクトップとスタートメニューにショートカットを作成
#
#  管理者権限は要りません。インストール先が %LOCALAPPDATA% 配下のためです。
#  SQL Server を新しく入れる場合だけ、別途 管理者権限が要ります。
# =====================================================================

[CmdletBinding()]
param(
    # インストール先。既定は %LOCALAPPDATA%\Programs\WorkflowKikanWeb
    [string] $InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\WorkflowKikanWeb'),

    # SQL Server の場所 (既定は config.json の値、無ければ .\SQLEXPRESS)
    [string] $SqlServer = '',

    # 待ち受けポート
    [int] $Port = 0,

    # データベースの作成を行わない
    [switch] $SkipDatabase,

    # 既にあるデータベースを作り直す (既存データは消えます)
    [switch] $Reinitialize,

    # ショートカットを作らない
    [switch] $NoShortcut,

    # 確認を一切せずに進める
    [switch] $Silent
)

$ErrorActionPreference = 'Stop'

$script:AppName  = 'ワークフロー型基幹システム (ブラウザ版)'
$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:Failed   = $false

# ---------------------------------------------------------------- 表示
function Write-Title {
    param([string] $Text)
    Write-Host ''
    Write-Host '=====================================================' -ForegroundColor DarkCyan
    Write-Host " $Text" -ForegroundColor Cyan
    Write-Host '=====================================================' -ForegroundColor DarkCyan
}

function Write-Step {
    param([string] $Text)
    Write-Host ''
    Write-Host "[$Text]" -ForegroundColor Yellow
}

function Write-Ok    { param([string] $Text) Write-Host "  OK   $Text" -ForegroundColor Green }
function Write-Info  { param([string] $Text) Write-Host "       $Text" -ForegroundColor Gray }
function Write-Warn2 { param([string] $Text) Write-Host "  !    $Text" -ForegroundColor Yellow }
function Write-Err   { param([string] $Text) Write-Host "  NG   $Text" -ForegroundColor Red }

function Confirm-Yes {
    param([string] $Question, [bool] $DefaultYes = $true)

    if ($Silent) { return $DefaultYes }

    $suffix = if ($DefaultYes) { '[Y/n]' } else { '[y/N]' }
    $answer = Read-Host "  $Question $suffix"

    if ([string]::IsNullOrWhiteSpace($answer)) { return $DefaultYes }
    return $answer -match '^(y|yes|は|はい)$'
}

# ---------------------------------------------------------------- 前提の確認
function Test-Node {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
        Write-Err 'Node.js が見つかりません。'
        Write-Info 'https://nodejs.org/ から LTS 版を入れてください (22 以上)。'
        return $false
    }

    $version = (& node --version).TrimStart('v')
    $major = [int]($version -split '\.')[0]

    if ($major -lt 22) {
        Write-Err "Node.js $version は古すぎます。22 以上が要ります。"
        return $false
    }

    Write-Ok "Node.js $version"
    return $true
}

function Test-OdbcDriver {
    $drivers = @()
    foreach ($key in @('HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers',
                       'HKLM:\SOFTWARE\WOW6432Node\ODBC\ODBCINST.INI\ODBC Drivers')) {
        if (Test-Path $key) {
            $props = Get-ItemProperty -Path $key
            $drivers += $props.PSObject.Properties |
                Where-Object { $_.Name -like 'ODBC Driver * for SQL Server' } |
                Select-Object -ExpandProperty Name
        }
    }

    $drivers = $drivers | Sort-Object -Unique
    $wanted = $drivers | Where-Object { $_ -match 'ODBC Driver (1[78]|[2-9][0-9]) for SQL Server' }

    if ($wanted.Count -eq 0) {
        Write-Err 'ODBC Driver for SQL Server が見つかりません。'
        Write-Info 'Microsoft の配布ページから「ODBC Driver 18 for SQL Server」を入れてください。'
        Write-Info 'https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server'
        return $false
    }

    Write-Ok ($wanted -join ' / ')
    return $true
}

function Test-SqlServer {
    param([string] $Server)

    try {
        # レジストリから SQL Server のインスタンスを探す
        $key = 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL'
        if (Test-Path $key) {
            $names = (Get-ItemProperty -Path $key).PSObject.Properties |
                Where-Object { $_.Name -notmatch '^PS' } |
                Select-Object -ExpandProperty Name

            if ($names.Count -gt 0) {
                Write-Ok ("SQL Server のインスタンス : " + ($names -join ', '))
                return $true
            }
        }
    }
    catch { }

    Write-Warn2 'この PC に SQL Server のインスタンスが見つかりません。'
    Write-Info '別の PC の SQL Server を使う場合は、-SqlServer で指定してください。'
    Write-Info '新しく入れる場合は SQL Server 2022 Express を導入してください。'
    return $false
}

# ---------------------------------------------------------------- コピー
function Copy-Files {
    param([string] $SourceDir, [string] $TargetDir)

    # 配らないもの : 取得し直せる部品・組み立て済みの画面・作業用
    $exclude = @('node_modules', 'dist', 'tmp', '.git', '.vs', 'logs')

    if (Test-Path $TargetDir) {
        Write-Info '前の版を片づけています ...'
        foreach ($item in Get-ChildItem -Path $TargetDir -Force) {
            # 設定と証憑・出力は残す
            if ($item.Name -in @('config.json', 'receipts', 'export')) { continue }
            Remove-Item -Path $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    else {
        New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
    }

    Write-Info "コピー先 : $TargetDir"

    foreach ($item in Get-ChildItem -Path $SourceDir -Force) {
        if ($item.Name -in $exclude) { continue }
        if ($item.Name -eq 'installer' -and $item.PSIsContainer) { continue }

        $dest = Join-Path $TargetDir $item.Name

        if ($item.PSIsContainer) {
            Copy-Item -Path $item.FullName -Destination $dest -Recurse -Force -Exclude $exclude
            # 入れ子の node_modules / dist / tmp も落とす
            foreach ($name in $exclude) {
                Get-ChildItem -Path $dest -Filter $name -Recurse -Force -Directory -ErrorAction SilentlyContinue |
                    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
        else {
            Copy-Item -Path $item.FullName -Destination $dest -Force
        }
    }

    Write-Ok 'ファイルをコピーしました。'
    return $true
}

# ---------------------------------------------------------------- 設定
function Write-Config {
    param([string] $TargetDir)

    $file = Join-Path $TargetDir 'server\config.json'

    $current = @{}
    if (Test-Path $file) {
        try { $current = Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable }
        catch { $current = @{} }
    }

    if ($SqlServer) { $current['sqlServer'] = $SqlServer }
    if ($Port -gt 0) { $current['port'] = $Port }

    if ($current.Count -eq 0) {
        Write-Info '設定は既定値のまま使います (config.json は作りません)。'
        return
    }

    $json = $current | ConvertTo-Json -Depth 8
    [System.IO.File]::WriteAllText($file, $json, (New-Object System.Text.UTF8Encoding $false))
    Write-Ok "config.json を書きました。"
}

# ---------------------------------------------------------------- 組み立て
function Build-App {
    param([string] $TargetDir)

    Write-Info '部品を取得しています (初回は数分かかります) ...'

    foreach ($part in @('server', 'web')) {
        Push-Location (Join-Path $TargetDir $part)
        try {
            & npm install --no-fund --no-audit --loglevel=error
            if ($LASTEXITCODE -ne 0) {
                Write-Err "$part の部品の取得に失敗しました。"
                return $false
            }
        }
        finally { Pop-Location }
    }

    Write-Ok '部品を取得しました。'

    Write-Info '画面を組み立てています ...'
    Push-Location (Join-Path $TargetDir 'web')
    try {
        & npm run build
        if ($LASTEXITCODE -ne 0) {
            Write-Err '画面の組み立てに失敗しました。'
            return $false
        }
    }
    finally { Pop-Location }

    Write-Ok '画面を組み立てました。'
    return $true
}

# ---------------------------------------------------------------- データベース
function Initialize-Database {
    param([string] $TargetDir)

    Push-Location (Join-Path $TargetDir 'server')
    try {
        & node src\db-setup.js --status | Out-Null
        $status = $LASTEXITCODE

        if ($status -eq 2) {
            Write-Err 'SQL Server へ接続できません。'
            Write-Info '後から次のコマンドでやり直せます :'
            Write-Info "  cd `"$TargetDir\server`" && node src\db-setup.js"
            return $false
        }

        if ($status -eq 0) {
            Write-Ok 'データベースは既にあります。'

            if (-not $Reinitialize) {
                if ($Silent) { return $true }
                if (-not (Confirm-Yes 'データベースを作り直しますか? (既存のデータは消えます)' $false)) {
                    Write-Info '既存のデータベースをそのまま使います。'
                    return $true
                }
            }
            else {
                Write-Warn2 '-Reinitialize が指定されたため作り直します。'
            }

            & node src\db-setup.js --force
        }
        else {
            Write-Info 'データベースを作成しています ...'
            & node src\db-setup.js
        }

        if ($LASTEXITCODE -ne 0) {
            Write-Err 'データベースの作成に失敗しました。'
            return $false
        }

        Write-Ok 'データベースの準備ができました。'
        return $true
    }
    finally { Pop-Location }
}

# ---------------------------------------------------------------- ショートカット
function New-Shortcut {
    param(
        [string] $Path,
        [string] $Target,
        [string] $WorkingDir,
        [string] $Description
    )

    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($Path)
    $link.TargetPath = $Target
    $link.WorkingDirectory = $WorkingDir
    $link.Description = $Description
    $link.IconLocation = "$env:SystemRoot\System32\shell32.dll,14"
    $link.Save()
}

function Add-Shortcuts {
    param([string] $TargetDir)

    $start = Join-Path $TargetDir 'start.cmd'

    $desktop = [Environment]::GetFolderPath('Desktop')
    New-Shortcut -Path (Join-Path $desktop "$AppName.lnk") `
                 -Target $start -WorkingDir $TargetDir `
                 -Description 'ブラウザで使う基幹システムを起動します'

    $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'ワークフロー型基幹システム'
    New-Item -ItemType Directory -Path $menu -Force | Out-Null

    New-Shortcut -Path (Join-Path $menu "$AppName.lnk") `
                 -Target $start -WorkingDir $TargetDir `
                 -Description 'ブラウザで使う基幹システムを起動します'

    New-Shortcut -Path (Join-Path $menu 'アンインストール.lnk') `
                 -Target (Join-Path $TargetDir 'uninstall.cmd') -WorkingDir $TargetDir `
                 -Description 'ワークフロー型基幹システム (ブラウザ版) を削除します'

    Write-Ok 'デスクトップとスタートメニューにショートカットを作りました。'
    return $true
}

# ---------------------------------------------------------------- アンインストーラー
function Add-Uninstaller {
    param([string] $TargetDir)

    $source = Join-Path $PSScriptRoot 'uninstall.ps1'
    $targetPs1 = Join-Path $TargetDir 'uninstall.ps1'
    $targetCmd = Join-Path $TargetDir 'uninstall.cmd'

    Copy-Item -Path $source -Destination $targetPs1 -Force

    $cmd = @"
@echo off
setlocal
title ワークフロー型基幹システム (ブラウザ版) のアンインストール
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1" %*
pause
endlocal
"@

    # cmd は CP932 + CRLF でないと日本語が化ける
    $cmd = $cmd -replace "`r?`n", "`r`n"
    [System.IO.File]::WriteAllText($targetCmd, $cmd, [System.Text.Encoding]::GetEncoding(932))

    Write-Ok 'アンインストーラーを置きました。'
}

# ================================================================
#  本体
# ================================================================
Write-Title "$AppName のインストール"

Write-Step '1. 前提の確認'
if (-not (Test-Node)) { exit 1 }
if (-not (Test-OdbcDriver)) { exit 1 }

$server = if ($SqlServer) { $SqlServer } else { '.\SQLEXPRESS' }
Test-SqlServer -Server $server | Out-Null

Write-Host ''
Write-Info "インストール先 : $InstallDir"
if (-not (Confirm-Yes 'この内容で進めますか?' $true)) {
    Write-Info '中止しました。'
    exit 1
}

Write-Step '2. ファイルのコピー'
if (-not (Copy-Files -SourceDir $RepoRoot -TargetDir $InstallDir)) { exit 2 }
Write-Config -TargetDir $InstallDir

Write-Step '3. 部品の取得と画面の組み立て'
if (-not (Build-App -TargetDir $InstallDir)) { $script:Failed = $true }

Write-Step '4. データベース'
if ($SkipDatabase) {
    Write-Info '-SkipDatabase が指定されたため飛ばします。'
}
elseif (-not $script:Failed) {
    if (-not (Initialize-Database -TargetDir $InstallDir)) { $script:Failed = $true }
}

Write-Step '5. ショートカット'
if ($NoShortcut) {
    Write-Info '-NoShortcut が指定されたため作りません。'
}
else {
    Add-Shortcuts -TargetDir $InstallDir | Out-Null
}

Add-Uninstaller -TargetDir $InstallDir

Write-Title '完了'

if ($script:Failed) {
    Write-Warn2 '一部の手順が終わっていません。上のメッセージを確認してください。'
    Write-Info "インストール先 : $InstallDir"
    exit 2
}

Write-Ok "$AppName を入れました。"
Write-Host ''
Write-Info "起動     : デスクトップのショートカット、または $InstallDir\start.cmd"
Write-Info '画面     : http://localhost:5180/'
Write-Info 'ログイン : admin / Admin#2026 (他の利用者は Pass#2026)'
Write-Host ''
Write-Info "設定     : $InstallDir\server\config.json"
Write-Info "Entra ID でサインインさせる場合は README.md の「5. Entra ID サインインの設定手順」を参照"
Write-Info "アンインストール : $InstallDir\uninstall.cmd"
exit 0
