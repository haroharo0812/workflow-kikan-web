<#
  ミドルウェアの事前導入。

  このシステムが動くのに要るのは次の 2 つだけ。
    - Node.js 22 以上
    - ODBC Driver 18 for SQL Server

  SQL Server はここでは入れない。新しく入れる場合は db\install-sqlexpress.cmd を使う
  (既にある SQL Server を使うなら、何もしなくてよい)。

  winget があれば winget で入れる。無ければ Microsoft / Node.js の配布元から
  直接取ってきて、無人で入れる。

  終了コード
    0 : 揃っている (もともと入っていた場合も含む)
    1 : 入れられなかった
    740 : 管理者として実行していない
#>

[CmdletBinding()]
param(
  # 既に入っていても入れ直す。
  [switch] $Force
)

$ErrorActionPreference = 'Stop'

$work = Join-Path $env:TEMP 'wfkweb-prereq'
if (-not (Test-Path $work)) { New-Item -ItemType Directory $work -Force | Out-Null }

function Write-Info($m) { Write-Host "  $m" }
function Write-Ok($m) { Write-Host "  $m" -ForegroundColor Green }
function Write-Warn($m) { Write-Host "  $m" -ForegroundColor Yellow }
function Write-Err($m) { Write-Host "  $m" -ForegroundColor Red }

function Write-Head($t) {
  Write-Host ''
  Write-Host $t -ForegroundColor Cyan
  Write-Host ('-' * 62) -ForegroundColor DarkGray
}

Write-Host '====================================================='
Write-Host ' ワークフロー型基幹システム (ブラウザ版)'
Write-Host ' ミドルウェアの事前導入'
Write-Host '====================================================='

# ------------------------------------------------------------ 権限
$admin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
         ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $admin) {
  Write-Host ''
  Write-Err 'このスクリプトは管理者として実行してください。'
  Write-Info 'install-prereq.cmd を右クリック → [管理者として実行]'
  exit 740
}

# winget は Windows Server や古い Windows 10 には無いことがある
$winget = (Get-Command winget -ErrorAction SilentlyContinue)
if ($winget) {
  Write-Info "winget : $($winget.Source)"
} else {
  Write-Info 'winget : 無し (配布元から直接取得します)'
}

function Install-ByWinget {
  param([string] $Id)

  if (-not $winget) { return $false }

  & winget install --id $Id --exact --silent `
    --accept-package-agreements --accept-source-agreements 2>&1 | Out-Host

  # 0 = 導入, 0x8A15002B = 既に最新 (どちらも目的は果たしている)
  return ($LASTEXITCODE -eq 0 -or $LASTEXITCODE -eq -1978335189)
}

function Install-ByMsi {
  param([string] $Url, [string] $FileName, [string] $ExtraArgs = '')

  $file = Join-Path $work $FileName

  if (-not (Test-Path $file)) {
    Write-Info "取得しています : $Url"
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $Url -OutFile $file -UseBasicParsing
  } else {
    Write-Info "取得済みのものを使います : $file"
  }

  $log = Join-Path $work ($FileName + '.log')
  $args = @('/i', "`"$file`"", '/qn', '/norestart', '/l*v', "`"$log`"")
  if ($ExtraArgs) { $args += $ExtraArgs }

  Write-Info '入れています (数分かかることがあります) ...'
  $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList $args -Wait -PassThru

  # 3010 = 要再起動。入ってはいる
  if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010) { return $true }

  Write-Err "msiexec が $($p.ExitCode) で終わりました。記録 : $log"
  return $false
}

$failed = @()

# ------------------------------------------------------------ Node.js
Write-Head 'Node.js'

$node = Get-Command node -ErrorAction SilentlyContinue
$nodeOk = $false

if ($node -and -not $Force) {
  $ver = (& node --version).Trim()
  $major = [int]($ver -replace '^v(\d+)\..*$', '$1')

  if ($major -ge 22) {
    Write-Ok "既に入っています : $ver"
    $nodeOk = $true
  } else {
    Write-Warn "$ver は古いため、入れ直します (22 以上が必要)"
  }
}

if (-not $nodeOk) {
  if (Install-ByWinget 'OpenJS.NodeJS.LTS') {
    Write-Ok 'Node.js (LTS) を入れました。'
    $nodeOk = $true
  } else {
    Write-Warn 'winget では入りませんでした。配布元から取得します。'

    # 配布元が示す LTS の版を読む (版を決め打ちにしない)
    try {
      $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
      $lts = ($index | Where-Object { $_.lts } | Select-Object -First 1).version
      $url = "https://nodejs.org/dist/$lts/node-$lts-x64.msi"

      if (Install-ByMsi $url "node-$lts-x64.msi") {
        Write-Ok "Node.js $lts を入れました。"
        $nodeOk = $true
      }
    } catch {
      Write-Err "取得できませんでした : $($_.Exception.Message)"
    }
  }
}

if (-not $nodeOk) {
  $failed += 'Node.js (https://nodejs.org/ja/download から LTS の Windows Installer (.msi) を入れてください)'
}

# ------------------------------------------------------------ ODBC Driver 18
Write-Head 'ODBC Driver 18 for SQL Server'

$odbcOk = $false

if (-not $Force) {
  $drivers = @()
  try {
    $drivers = (Get-OdbcDriver -Platform 64-bit -ErrorAction Stop).Name
  } catch {
    $key = 'HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers'
    if (Test-Path $key) { $drivers = (Get-Item $key).GetValueNames() }
  }

  $found = @($drivers | Where-Object { $_ -match 'ODBC Driver (1[78]) for SQL Server' })
  if ($found.Count -gt 0) {
    Write-Ok "既に入っています : $($found -join ' / ')"
    $odbcOk = $true
  }
}

if (-not $odbcOk) {
  if (Install-ByWinget 'Microsoft.msodbcsql.18') {
    Write-Ok 'ODBC Driver 18 を入れました。'
    $odbcOk = $true
  } else {
    Write-Warn 'winget では入りませんでした。'
    Write-Info '次のページから x64 版を取得し、手で入れてください。'
    Write-Info 'https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server'
    Write-Info '(使用許諾への同意が要るため、無人での取得は行いません)'
  }
}

if (-not $odbcOk) {
  $failed += 'ODBC Driver 18 for SQL Server'
}

# ------------------------------------------------------------ まとめ
Write-Head '結果'

if ($failed.Count -eq 0) {
  Write-Ok 'ミドルウェアは揃いました。'
  Write-Host ''
  Write-Info '次にすること'
  Write-Info '  1. SQL Server がまだ無ければ db\install-sqlexpress.cmd (管理者として実行)'
  Write-Info '  2. installer\precheck.cmd で確認'
  Write-Info '  3. install.cmd で導入'
  Write-Host ''
  Write-Warn 'PATH の変更を反映するため、コマンドプロンプトは開き直してください。'
  exit 0
}

Write-Err '入れられなかったものがあります。'
foreach ($f in $failed) { Write-Info "  - $f" }
exit 1
