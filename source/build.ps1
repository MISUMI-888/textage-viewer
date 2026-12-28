# textage-viewer.exe をビルドする。Windows 標準の .NET Framework の csc.exe だけを使う。
# 使い方: powershell -ExecutionPolicy Bypass -File build.ps1
# 出力先は一つ上のフォルダ（textage-viewer\textage-viewer.exe）。DLL と画面のファイルは textage-viewer\app\ にある。
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "C# コンパイラが見つかりません: $csc" }

$root = Split-Path $PSScriptRoot -Parent
$appDir = Join-Path $root "app"
$exe = Join-Path $root "textage-viewer.exe"

$refs = @(
  (Join-Path $appDir "Microsoft.Web.WebView2.Core.dll"),
  (Join-Path $appDir "Microsoft.Web.WebView2.WinForms.dll"),
  "System.Windows.Forms.dll",
  "System.Drawing.dll"
) | ForEach-Object { "/reference:$_" }

& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
  /win32manifest:src\app.manifest `
  /win32icon:src\app.ico `
  "/out:$exe" @refs src\*.cs
if ($LASTEXITCODE -ne 0) { throw "コンパイルに失敗しました（終了コード $LASTEXITCODE）" }

Write-Output "ビルドしました: $exe"
