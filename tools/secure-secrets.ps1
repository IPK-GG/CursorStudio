# secure-secrets.ps1 —— 把 .secrets 目录收紧到只有当前用户能访问
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\secure-secrets.ps1
#
# 做法：去掉继承来的权限（Users/Everyone 等），只保留当前用户的完全控制。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root '.secrets'

if (-not (Test-Path $dir)) {
  Write-Host '没有 .secrets 目录，跳过'
  exit 0
}

$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
Write-Host ('当前用户：' + $me)

try {
  & icacls $dir /inheritance:r /grant:r ("{0}:(OI)(CI)F" -f $me) | Out-Null
  Get-ChildItem -LiteralPath $dir -File -Force | ForEach-Object {
    & icacls $_.FullName /inheritance:r /grant:r ("{0}:F" -f $me) | Out-Null
  }
  Write-Host ('已收紧：仅 ' + $me + ' 可读写 ' + $dir)
} catch {
  Write-Host ('收紧失败：' + $_.Exception.Message)
  exit 1
}

Write-Host '当前权限：'
& icacls $dir
