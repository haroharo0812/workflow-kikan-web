# デスクトップのショートカットからセットアップを起動し、ウィザードを最後まで操作して各画面を撮る
# (Windows PowerShell 5.1 で実行)。完了の画面で「今すぐ起動する」を付けたまま [完了] を押し、
# インストール先の node.exe でサーバーが起動し、http://localhost:5180/ が応答することまで確かめる。
# (サーバーは起動したまま残す。ブラウザでのログインは別に確かめる)
#   powershell -NoProfile -File installer\setup-check.ps1 -OutDir <撮影先>
param([string]$OutDir, [string]$Link = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'ワークフロー型基幹システム (ブラウザ版) セットアップ v1.0.0.lnk'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  // 子ウィンドウ (ボタンなど) を表示文字列で探す。見えているものだけ
  public static IntPtr FindChild(IntPtr parent, string text) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(parent, (h, l) => {
      var sb = new StringBuilder(256);
      GetWindowText(h, sb, 256);
      if (sb.ToString() == text && IsWindowVisible(h)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
New-Item -ItemType Directory -Force $OutDir | Out-Null
$A = [System.Windows.Automation.AutomationElement]
$root = $A::RootElement

function Shot($h, $name) {
  # 後ろに隠れた窓は自前で描く部分 (左の帯) が描き直されず空で撮れることがあるため、前に出してから撮る
  [W]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 400
  $r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
  $bmp = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
  $g = [System.Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
  [W]::PrintWindow($h, $dc, 2) | Out-Null
  $g.ReleaseHdc($dc); $g.Dispose()
  $bmp.Save((Join-Path $OutDir $name), [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  Write-Output "撮影: $name"
}
function FindWindow($pattern, $sec) {
  for ($i = 0; $i -lt $sec * 4; $i++) {
    foreach ($w in $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($w.Current.Name -like $pattern) { return $w }
    }
    Start-Sleep -Milliseconds 250
  }
  throw "ウィンドウが出ません: $pattern"
}
function Button($win, $name) {
  # 平らな (FlatStyle.Flat) ボタンは UI オートメーションでは Pane に見え、Invoke できない。
  # Win32 の子ウィンドウを表示文字列で探し、BM_CLICK を送る (PostMessage なので確認の画面が出ても止まらない)
  $b = [W]::FindChild([IntPtr]$win.Current.NativeWindowHandle, $name)
  if ($b -eq [IntPtr]::Zero) { throw "ボタンがありません: $name" }
  return $b
}
function Click($win, $name) {
  [W]::PostMessage((Button $win $name), 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
  Start-Sleep -Milliseconds 800
}

Get-Process 'WorkflowKikanWeb_Setup*' -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Output "ショートカット: $Link (存在: $(Test-Path $Link))"
Start-Process $Link
$win = FindWindow '*(ブラウザ版) セットアップ' 30
$h = [IntPtr]$win.Current.NativeWindowHandle
Start-Sleep 1
Shot $h '01_ようこそ.png'
Click $win '次へ >'; Shot $h '02_設定.png'
Click $win '次へ >'; Start-Sleep 2; Shot $h '03_環境の確認.png'
Click $win 'インストール'
# 起動中の確認が出たら OK
Start-Sleep 1
foreach ($w in $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($w.Current.ProcessId -eq $win.Current.ProcessId -and $w.Current.NativeWindowHandle -ne $win.Current.NativeWindowHandle) { Click $w 'OK' }
}
for ($i = 0; $i -lt 240; $i++) {
  $n = Button $win '次へ >'
  if ([W]::IsWindowEnabled($n)) { break }
  Start-Sleep -Milliseconds 500
}
Shot $h '04_インストール.png'
Click $win '次へ >'; Shot $h '05_完了.png'
Click $win '完了'

# start.cmd がサーバーを起動するのを待つ
$ok = $false
for ($i = 0; $i -lt 120; $i++) {
  try { $r = Invoke-WebRequest 'http://localhost:5180/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch { }
  Start-Sleep -Milliseconds 500
}
if (-not $ok) { throw 'サーバーが応答しません (http://localhost:5180/)' }
$dir = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WorkflowKikanWeb').InstallLocation
$node = Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) }
if (-not $node) { throw "インストール先 ($dir) の node.exe が動いていません" }
Write-Output "サーバー: $($node[0].Path) が http://localhost:5180/ で応答 ($($i / 2) 秒)"
Write-Output 'OK'
