# AI 失败重试 + 自动导出 端到端（mock 网关，零成本）
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\ai-retry-e2e.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe' }
$chrome = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe')
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) { throw '找不到 Chrome' }

$port = 8789
$gw = Start-Process -FilePath $node -ArgumentList @(
  (Join-Path $root 'server\gateway.js'), '--port', $port, '--provider', 'mock', '--root', $root
) -PassThru -WindowStyle Hidden

$profile = Join-Path $env:TEMP ('cs-retrye2e-' + [guid]::NewGuid().ToString('N'))
$proc = $null
try {
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    try { $h = Invoke-RestMethod ("http://127.0.0.1:$port/health") -TimeoutSec 2; break } catch { }
  }
  if (-not $h) { throw '网关没起来' }

  $proc = Start-Process -FilePath $chrome -PassThru -ArgumentList @(
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--hide-scrollbars',
    '--remote-debugging-port=9242', "--user-data-dir=$profile", 'about:blank'
  )
  Start-Sleep -Milliseconds 1400
  & $node (Join-Path $root 'test\ai-retry.js') 9242 ("http://127.0.0.1:$port/") (Join-Path $root 'test\out\downloads-retry')
  $code = $LASTEXITCODE
} finally {
  if ($proc -and -not $proc.HasExited) { try { & taskkill /PID $proc.Id /T /F 2>$null | Out-Null } catch { } }
  Start-Sleep -Milliseconds 300
  Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
  if ($gw -and -not $gw.HasExited) { Stop-Process -Id $gw.Id -Force -ErrorAction SilentlyContinue }
}
exit $code
