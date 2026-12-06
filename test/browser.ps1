# 起一个无头 Chrome，跑 test/cdp-selftest.js，然后干净地收掉。
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\browser.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\browser.ps1 -Url "file:///.../index.html"
#
# Chrome 的临时 profile 放在项目下的 .tmp\ 里，不占 C 盘。

param(
  [string]$Url = '',
  [int]$Port = 9222
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tmp = Join-Path $root '.tmp'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

$chrome = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe')
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if (-not $chrome) { throw '没找到 Chrome / Edge' }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe' }
if (-not (Test-Path $node)) { throw '没找到 node' }

$profile = Join-Path $tmp ('chrome-' + [guid]::NewGuid().ToString('N'))
$args = @(
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', "--remote-debugging-port=$Port", "--user-data-dir=$profile", 'about:blank'
)

$proc = Start-Process -FilePath $chrome -PassThru -ArgumentList $args
try {
  Start-Sleep -Milliseconds 1300
  if ($Url) {
    & $node (Join-Path $root 'test\cdp-selftest.js') $Port $Url
  } else {
    & $node (Join-Path $root 'test\cdp-selftest.js') $Port
  }
  $code = $LASTEXITCODE
} finally {
  if ($proc -and -not $proc.HasExited) { try { & taskkill /PID $proc.Id /T /F 2>$null | Out-Null } catch { } }
  Start-Sleep -Milliseconds 300
  Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
}
exit $code
