# 一条命令跑完全部验收：编码 → Windows API → 安装脚本（可选：浏览器自检）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1 -Browser
#
# -Browser 会拉起本机 Chrome 跑 index.html?selftest=1。注意：Chrome 需要创建系统管道，
# 在受限沙箱里起不来，得在普通终端里跑。任何一步失败，最后都会以非 0 退出码结束。

param([switch]$Browser)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'test\out'

function Find-Tool([string]$name, [string]$fallback) {
  $c = Get-Command $name -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  if ($fallback -and (Test-Path $fallback)) { return $fallback }
  return $null
}

function Find-Browser {
  $cands = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe')
  )
  foreach ($c in $cands) { if ($c -and (Test-Path $c)) { return $c } }
  return $null
}

$node = Find-Tool 'node' 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$python = Find-Tool 'python' 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
if (-not $node) { throw '找不到 node，无法跑 JS 侧的测试' }

$steps = @()
function Run-Step([string]$title, [scriptblock]$body) {
  Write-Host ''
  Write-Host ('=== ' + $title + ' ===')
  $global:LASTEXITCODE = 0
  & $body
  $script:steps += [pscustomobject]@{ title = $title; code = $LASTEXITCODE }
}

Run-Step '静态检查 / 抽取安装脚本' {
  & $node (Join-Path $root 'test\static-check.js')
}

Run-Step '生成 .cur / .ani / .zip' {
  & $node (Join-Path $root 'test\node-test.js')
}

Run-Step 'Windows API 验收（LoadCursorFromFile / LoadImage）' {
  if (-not $python) { Write-Host '跳过：没找到 python'; return }
  & $python (Join-Path $root 'test\win-verify.py')
}

Run-Step '安装脚本实测（注册表用内存桩）' {
  & (Join-Path $root 'test\installer-test.ps1')
}

if ($Browser) {
  Run-Step '浏览器自检（无头 Chrome）' {
    $chrome = Find-Browser
    if (-not $chrome) { Write-Host '跳过：没找到 Chrome / Edge'; return }
    $profile = Join-Path $env:TEMP ('cs-run-' + [guid]::NewGuid().ToString('N'))
    $proc = Start-Process -FilePath $chrome -PassThru -ArgumentList @(
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--hide-scrollbars', '--remote-debugging-port=9222', "--user-data-dir=$profile", 'about:blank')
    try {
      Start-Sleep -Milliseconds 1200
      & $node (Join-Path $root 'test\cdp-selftest.js') 9222
    } finally {
      if ($proc -and -not $proc.HasExited) { & taskkill /PID $proc.Id /T /F | Out-Null }
      Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
} else {
  Write-Host ''
  Write-Host '（浏览器自检未跑：加 -Browser 开启，需要本机 Chrome，且不能在受限沙箱里跑）'
}

Write-Host ''
Write-Host '==== 汇总 ===='
foreach ($s in $steps) {
  $mark = 'PASS'
  if ($s.code -ne 0) { $mark = 'FAIL' }
  Write-Host ('  ' + $mark + '  ' + $s.title)
}
$failed = @($steps | Where-Object { $_.code -ne 0 })
if ($failed.Count -gt 0) {
  Write-Host ''
  Write-Host ('有 ' + $failed.Count + ' 步失败')
  exit 1
}
Write-Host ''
Write-Host '全部通过'
