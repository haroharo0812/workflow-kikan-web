# ワークフロー型基幹システム (ブラウザ版) のインストーラー EXE を作る
#
#   pwsh -File installer\build-setup.ps1   … package\WorkflowKikanWeb_Setup_v<版>.exe を作る
#
# 1. 画面を組み立てる (web: npm run build)
# 2. サーバーの部品を、本番で使うものだけ入れ直した写しを作る (server: npm ci --omit=dev)
# 3. サーバー・画面・部品・この PC の Node.js (node.exe)・起動用の start.cmd を payload.zip にまとめる
#    (開発機の設定 server\config.json は入れない。Entra ID のシークレットなどが入っているため)
# 4. .NET Framework 4.8 のセットアップ (installer\setup) に埋め込む
#
# できた EXE 1 つを配れば、導入先に Node.js が無くても入れられる。データベースは C# 版のセットアップが作る。
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$work = Join-Path $repo 'tmp\setup'
$stage = Join-Path $work 'stage'
$payload = Join-Path $work 'payload.zip'
$setupProj = Join-Path $PSScriptRoot 'setup\WorkflowKikanWeb.Setup.csproj'
$outDir = Join-Path $repo 'package'

foreach ($cmd in 'dotnet', 'node', 'npm') {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd が見つかりません。" }
}
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null

function Copy-Tree([string] $Source, [string] $Dest) {
    New-Item -ItemType Directory -Force $Dest | Out-Null
    # robocopy の終了コードは 8 未満なら成功
    & robocopy $Source $Dest /E /NFL /NDL /NJH /NJS /NP /XD .cache | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "コピーに失敗しました : $Source" }
}

Write-Host '[1/4] 画面を組み立てます (npm run build)'
Push-Location (Join-Path $repo 'web')
try {
    if (-not (Test-Path 'node_modules')) { & npm install --no-fund --no-audit --loglevel=error | Out-Null }
    & npm run build --silent | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '画面の組み立てに失敗しました。' }
}
finally { Pop-Location }

Write-Host '[2/4] サーバーの部品を取得します (npm ci --omit=dev)'
$serverWork = Join-Path $work 'server-modules'
New-Item -ItemType Directory -Force $serverWork | Out-Null
Copy-Item (Join-Path $repo 'server\package.json'), (Join-Path $repo 'server\package-lock.json') $serverWork
Push-Location $serverWork
try {
    & npm ci --omit=dev --no-fund --no-audit --loglevel=error | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'サーバーの部品の取得に失敗しました。' }
}
finally { Pop-Location }

Write-Host '[3/4] 配布物をまとめます'
$server = Join-Path $stage 'server'
Copy-Tree (Join-Path $repo 'server\src') (Join-Path $server 'src')
Copy-Item (Join-Path $repo 'server\package.json') $server
Copy-Tree (Join-Path $serverWork 'node_modules') (Join-Path $server 'node_modules')
Copy-Tree (Join-Path $repo 'web\dist') (Join-Path $stage 'web\dist')
Copy-Item (Join-Path $PSScriptRoot 'templates\start.cmd') (Join-Path $stage 'start.cmd')
Copy-Item (Join-Path $repo 'app.ico') $stage
if (Test-Path (Join-Path $repo 'README.md')) { Copy-Item (Join-Path $repo 'README.md') $stage }

$node = (Get-Command node).Source
New-Item -ItemType Directory -Force (Join-Path $stage 'node') | Out-Null
Copy-Item $node (Join-Path $stage 'node\node.exe')
$nodeVersion = (& $node --version).Trim()
Set-Content (Join-Path $stage 'node\VERSION.txt') "Node.js $nodeVersion" -Encoding ascii
Write-Host "      Node.js $nodeVersion を同梱します"

# 開発機の設定は入れない (コピー元に無いはずだが、念のため)
foreach ($f in 'server\config.json', 'server\receipts', 'server\export') {
    $p = Join-Path $stage $f
    if (Test-Path $p) { Remove-Item $p -Recurse -Force }
}
if (Get-ChildItem $stage -Recurse -Filter 'config.json' | Where-Object { $_.DirectoryName -eq $server }) { throw 'config.json が配布物に残っています。' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $payload, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Write-Host ("      payload.zip {0:N0} MB" -f ((Get-Item $payload).Length / 1MB))

Write-Host '[4/4] セットアップ EXE を組み立てます'
$build = Join-Path $work 'bin'
& dotnet build $setupProj -c Release -o $build --nologo -v q "-p:PayloadPath=$payload"
if ($LASTEXITCODE -ne 0) { throw 'セットアップのビルドに失敗しました。' }
$version = ([xml](Get-Content $setupProj -Raw)).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
New-Item -ItemType Directory -Force $outDir | Out-Null
$exe = Join-Path $outDir "WorkflowKikanWeb_Setup_v$version.exe"
Copy-Item (Join-Path $build 'WorkflowKikanWeb_Setup.exe') $exe -Force
Write-Host ("できました : {0} ({1:N0} MB)" -f $exe, ((Get-Item $exe).Length / 1MB))
