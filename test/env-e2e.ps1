# 环境端到端：构建 test / prod 产物，用本地静态服务按"线上视角"跑一遍
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\env-e2e.ps1
#
# 验三件事：
#   1. test 环境：health.json 正确、徽标 TEST、17 项页面自检通过
#   2. prod 环境：徽标 PROD、前端不存 key、?selftest=1 被环境开关挡住
#   3. 构建产物能通过 HTTP 服务（不是只能 file:// 打开）

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe' }
if (-not (Test-Path $node)) { throw '找不到 node' }

$results = @()
function Step([string]$name, [scriptblock]$body) {
  Write-Host ''
  Write-Host ('=== ' + $name + ' ===')
  $global:LASTEXITCODE = 0
  & $body
  $script:results += [pscustomobject]@{ name = $name; code = $LASTEXITCODE }
}

function Wait-Health([string]$url) {
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 200
    try { return Invoke-RestMethod $url -TimeoutSec 2 } catch { }
  }
  throw ('服务没起来：' + $url)
}

Step 'test 环境：构建 + 自检 17 项' {
  & $node (Join-Path $root 'tools\build.js') --env test --out (Join-Path $root 'dist\test') | Out-Null
  $srv = Start-Process -FilePath $node -ArgumentList @(
    (Join-Path $root 'tools\serve.js'), '--dir', (Join-Path $root 'dist\test'), '--port', '8099'
  ) -PassThru -WindowStyle Hidden
  try {
    $h = Wait-Health 'http://127.0.0.1:8099/health.json'
    Write-Host ('health: env=' + $h.env + ' version=' + $h.version + ' sha=' + $h.sha)
    & $node (Join-Path $root 'test\cdp-selftest.js') --launch --url 'http://127.0.0.1:8099/index.html?selftest=1'
  } finally {
    if ($srv -and -not $srv.HasExited) { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
  }
}

Step 'prod 环境：被环境开关挡住自检' {
  & $node (Join-Path $root 'tools\build.js') --env prod --out (Join-Path $root 'dist\prod') | Out-Null
  $srv = Start-Process -FilePath $node -ArgumentList @(
    (Join-Path $root 'tools\serve.js'), '--dir', (Join-Path $root 'dist\prod'), '--port', '8098'
  ) -PassThru -WindowStyle Hidden
  try {
    $h = Wait-Health 'http://127.0.0.1:8098/health.json'
    if ($h.env -ne 'prod') { throw ('health.json 环境不对：' + $h.env) }
    & $node (Join-Path $root 'test\cdp-selftest.js') --launch --expect-blocked --url 'http://127.0.0.1:8098/index.html?selftest=1'
  } finally {
    if ($srv -and -not $srv.HasExited) { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
  }
}

Write-Host ''
Write-Host '==== 环境端到端汇总 ===='
foreach ($r in $results) {
  $mark = 'PASS'
  if ($r.code -ne 0) { $mark = 'FAIL' }
  Write-Host ('  ' + $mark + '  ' + $r.name)
}
$failed = @($results | Where-Object { $_.code -ne 0 })
if ($failed.Count -gt 0) { exit 1 }
Write-Host '全部通过'
