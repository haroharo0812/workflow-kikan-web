<#
  構築前の確認。

  何も変更しない。「入っているか」「つながるか」を見て、足りないものと
  その対処だけを出す。install.cmd の前に実行する想定。

  終了コード
    0 : そのまま構築できる
    1 : 足りないものがある (対処を表示している)
#>

[CmdletBinding()]
param(
  # 待ち受けポート。config.json で変えているときだけ指定する。
  [int] $Port = 5180
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# 判定を貯めておく。最後にまとめて表にする。
$results = New-Object System.Collections.Generic.List[object]

function Add-Result {
  param([string] $Item, [string] $Found, [ValidateSet('OK', 'NG', '情報')] [string] $Verdict, [string] $Action = '')
  $results.Add([pscustomobject]@{ 項目 = $Item; 確認結果 = $Found; 判定 = $Verdict; 対処 = $Action })
}

function Write-Head($text) {
  Write-Host ''
  Write-Host $text -ForegroundColor Cyan
  Write-Host ('-' * 62) -ForegroundColor DarkGray
}

Write-Host '====================================================='
Write-Host ' ワークフロー型基幹システム (ブラウザ版) 構築前の確認'
Write-Host '====================================================='

# ------------------------------------------------------------ OS
Write-Head 'OS'

$os = Get-CimInstance Win32_OperatingSystem
$caption = $os.Caption.Trim()
$build = [int]$os.BuildNumber
Write-Host "  $caption (ビルド $build)"

# Windows 10 1809 = 17763。ODBC Driver 18 と Node.js 22 が動く下限に合わせる。
if ($build -ge 17763) {
  Add-Result 'OS' "$caption / ビルド $build" 'OK'
} else {
  Add-Result 'OS' "$caption / ビルド $build" 'NG' 'Windows 10 1809 / Windows Server 2019 以降が必要'
}

if ([Environment]::Is64BitOperatingSystem) {
  Add-Result 'アーキテクチャ' '64 ビット' 'OK'
} else {
  Add-Result 'アーキテクチャ' '32 ビット' 'NG' '64 ビット版の Windows が必要'
}

$ps = $PSVersionTable.PSVersion.ToString()
Write-Host "  PowerShell $ps"
Add-Result 'PowerShell' $ps 'OK'

$admin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
         ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Add-Result '管理者権限' $(if ($admin) { 'あり' } else { 'なし' }) '情報' `
  'アプリの導入には不要。ミドルウェアの導入にだけ必要'

# ------------------------------------------------------------ ディスク
$drive = (Get-Item $root).PSDrive.Name
$free = [math]::Round((Get-PSDrive $drive).Free / 1GB, 1)
Write-Host "  ${drive}: の空き $free GB"

if ($free -ge 2) {
  Add-Result 'ディスクの空き' "${drive}: $free GB" 'OK'
} else {
  Add-Result 'ディスクの空き' "${drive}: $free GB" 'NG' 'アプリと部品で 1 GB ほど使う。2 GB 以上空ける'
}

# ------------------------------------------------------------ Node.js
Write-Head 'Node.js'

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  $nodeVer = (& node --version).Trim()          # 例 v24.18.0
  $major = [int]($nodeVer -replace '^v(\d+)\..*$', '$1')
  Write-Host "  node $nodeVer  ($($node.Source))"

  if ($major -ge 22) {
    Add-Result 'Node.js' $nodeVer 'OK'
  } else {
    Add-Result 'Node.js' $nodeVer 'NG' '22 以上が必要。installer\install-prereq.cmd で入る'
  }

  $npm = Get-Command npm -ErrorAction SilentlyContinue
  if ($npm) {
    $npmVer = (& npm --version).Trim()
    Write-Host "  npm  $npmVer"
    Add-Result 'npm' $npmVer 'OK'
  } else {
    Add-Result 'npm' '見つからない' 'NG' 'Node.js を入れ直す'
  }
} else {
  Write-Host '  見つかりません' -ForegroundColor Yellow
  Add-Result 'Node.js' '未導入' 'NG' 'installer\install-prereq.cmd を管理者として実行'
  Add-Result 'npm' '未導入' 'NG' 'Node.js と一緒に入る'
}

# ------------------------------------------------------------ ODBC ドライバー
Write-Head 'ODBC ドライバー'

$drivers = @()
try {
  $drivers = (Get-OdbcDriver -Platform 64-bit -ErrorAction Stop).Name
} catch {
  # Get-OdbcDriver が無い環境ではレジストリを直接見る
  $key = 'HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers'
  if (Test-Path $key) { $drivers = (Get-Item $key).GetValueNames() }
}

$sqlDrivers = @($drivers | Where-Object { $_ -match 'ODBC Driver (1[78]) for SQL Server' })
foreach ($d in $sqlDrivers) { Write-Host "  $d" }

if ($sqlDrivers.Count -gt 0) {
  Add-Result 'ODBC ドライバー' ($sqlDrivers -join ' / ') 'OK'
} else {
  Write-Host '  見つかりません' -ForegroundColor Yellow
  Add-Result 'ODBC ドライバー' '未導入' 'NG' `
    'ODBC Driver 18 for SQL Server が必要。installer\install-prereq.cmd で入る'
}

# ------------------------------------------------------------ SQL Server
Write-Head 'SQL Server'

$services = @(Get-Service -Name 'MSSQL$*', 'MSSQLSERVER' -ErrorAction SilentlyContinue)
foreach ($s in $services) { Write-Host "  $($s.Name)  $($s.Status)" }

if ($services.Count -gt 0) {
  $running = @($services | Where-Object { $_.Status -eq 'Running' })
  if ($running.Count -gt 0) {
    Add-Result 'SQL Server サービス' (($running | ForEach-Object { $_.Name }) -join ' / ') 'OK'
  } else {
    Add-Result 'SQL Server サービス' '停止中' 'NG' `
      ("net start $($services[0].Name) で開始する")
  }
} else {
  Write-Host '  この PC には見つかりません' -ForegroundColor Yellow
  Add-Result 'SQL Server サービス' 'この PC には無し' '情報' `
    '別の PC の SQL Server を使うなら問題なし。新しく入れるなら db\install-sqlexpress.cmd'
}

# ------------------------------------------------------------ 実際につないでみる
Write-Head 'データベースへの接続'

if ($node -and $sqlDrivers.Count -gt 0) {
  # 接続の判断はアプリ自身に任せる (接続先の解決も同じ手順で行われる)
  Push-Location (Join-Path $root 'server')
  try {
    # 接続先の判断は config.json に任せる (アプリと同じ手順で解決される)
    & node 'src\db-setup.js' '--status'
    $rc = $LASTEXITCODE
  } finally {
    Pop-Location
  }

  switch ($rc) {
    0 { Add-Result 'データベース' '接続でき、必要なものが揃っている' 'OK' }
    2 { Add-Result 'データベース' '接続できない' 'NG' `
          'config.json の sqlServer を確認する。サービスの起動と TCP/IP の有効化も見る' }
    3 { Add-Result 'データベース' 'まだ作られていない' '情報' `
          'install.cmd が作る。先に作るなら server> node src\db-setup.js' }
    default { Add-Result 'データベース' "確認できない (終了コード $rc)" 'NG' 'メッセージを確認する' }
  }
} else {
  Write-Host '  Node.js か ODBC ドライバーが無いため、確認を飛ばします' -ForegroundColor Yellow
  Add-Result 'データベース' '未確認' '情報' 'Node.js と ODBC ドライバーを入れてから、もう一度実行する'
}

# ------------------------------------------------------------ ポート
Write-Head "待ち受けポート ($Port)"

$used = $null
try {
  $used = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
} catch { }

if ($used) {
  $owner = (Get-Process -Id $used.OwningProcess -ErrorAction SilentlyContinue).ProcessName
  Write-Host "  使用中 : $owner (PID $($used.OwningProcess))" -ForegroundColor Yellow
  Add-Result "ポート $Port" "使用中 ($owner)" '情報' `
    'このシステム自身なら問題なし。別のアプリなら config.json の port を変える'
} else {
  Write-Host '  空いています'
  Add-Result "ポート $Port" '空き' 'OK'
}

# ------------------------------------------------------------ インターネット
Write-Head '部品の取得先 (npm)'

$net = $false
try {
  $r = Invoke-WebRequest -Uri 'https://registry.npmjs.org/' -UseBasicParsing -TimeoutSec 8
  $net = ($r.StatusCode -eq 200)
} catch { }

if ($net) {
  Write-Host '  つながります'
  Add-Result 'npm への接続' 'つながる' 'OK'
} else {
  Write-Host '  つながりません' -ForegroundColor Yellow
  Add-Result 'npm への接続' 'つながらない' '情報' `
    '閉じた環境では、別の端末で npm install した node_modules ごと持ち込む'
}

# ------------------------------------------------------------ まとめ
Write-Host ''
Write-Host '====================================================='
Write-Host ' 確認結果'
Write-Host '====================================================='
$results | Format-Table -AutoSize -Wrap

$ng = @($results | Where-Object { $_.判定 -eq 'NG' })

Write-Host ''
if ($ng.Count -eq 0) {
  Write-Host 'このまま install.cmd を実行できます。' -ForegroundColor Green
  exit 0
}

Write-Host "足りないものが $($ng.Count) 件あります。上の「対処」の列をご覧ください。" -ForegroundColor Yellow
exit 1
