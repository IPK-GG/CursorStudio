# 一键验收 —— 引擎、真机 Windows API、安装脚本（可选浏览器）
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1 -Browser
#
# Chrome 的临时 profile 会放在项目下的 .tmp\，不占 C 盘。

param([switch]$Browser)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Find-Tool([string]$name, [string]$fallback) {
  $c = Get-Command $name -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  if ($fallback -and (Test-Path $fallback)) { return $fallback }
  return $null
}

$node = Find-Tool 'node' 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$python = Find-Tool 'python' 'C:\Users\HE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
if (-not $node) { throw '找不到 node' }

$steps = @()
function Run-Step([string]$title, [scriptblock]$body) {
  Write-Host ''
  Write-Host ('=== ' + $title + ' ===')
  $global:LASTEXITCODE = 0
  & $body
  $script:steps += [pscustomobject]@{ title = $title; code = $LASTEXITCODE }
}

Run-Step '静态检查（脚本顺序 / id 引用 / 安装脚本生成）' {
  & $node (Join-Path $root 'test\static-check.js')
}

Run-Step '引擎单元测试（缩放/分类/抠图/风格/热点/编码）' {
  & $node (Join-Path $root 'test\engine.test.js')
}

Run-Step '云端调用路径（假 fetch，不花钱）' {
  & $node (Join-Path $root 'test\ai.test.js')
}

Run-Step '主题包可安装性（install.inf / install.ps1 结构）' {
  & $node (Join-Path $root 'test\theme.test.js')
}

Run-Step '本地密钥权限（.secrets 仅当前用户）' {
  $script = Join-Path $root 'tools\secure-secrets.ps1'
  if (Test-Path $script) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $script | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'secure-secrets 失败' }
  }
}

Run-Step 'AI 网关（mock，不联网不花钱）' {
  & $node (Join-Path $root 'test\gateway.test.js')
}

Run-Step '编码器原始验收（v1 回归）' {
  & $node (Join-Path $root 'test\node-test.js')
}

Run-Step '端到端：引擎产出 .cur/.ani/主题 zip' {
  & $node (Join-Path $root 'test\e2e-export.js')
}

Run-Step '环境构建矩阵（dev / test / staging / prod）' {
  & $node (Join-Path $root 'test\build.test.js')
}

Run-Step 'Windows API 真机载入（v2 引擎产物）' {
  if (-not $python) { Write-Host '跳过：没找到 python'; return }
  & $python (Join-Path $root 'test\win-verify-v2.py')
}

Run-Step 'Windows API 真机载入（v1 编码器产物）' {
  if (-not $python) { Write-Host '跳过：没找到 python'; return }
  & $python (Join-Path $root 'test\win-verify.py')
}

Run-Step '安装脚本实测（注册表用内存桩）' {
  Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
  & (Join-Path $root 'test\installer-test.ps1')
}

if ($Browser) {
  Run-Step '无头浏览器端到端（页面自检 + 截图）' {
    & (Join-Path $root 'test\browser.ps1')
  }
  Run-Step '环境端到端（test 产物 + prod 拦截自检）' {
    & (Join-Path $root 'test\env-e2e.ps1')
  }
  Run-Step 'AI 换姿势端到端（mock 网关，零成本）' {
    & (Join-Path $root 'test\ai-e2e.ps1')
  }
  Run-Step 'AI 失败重试 + 自动导出（mock 网关）' {
    & (Join-Path $root 'test\ai-retry-e2e.ps1')
  }
  Run-Step 'AI 断点续跑（刷新后恢复，mock 网关）' {
    & (Join-Path $root 'test\ai-resume-e2e.ps1')
  }
  Run-Step '示例角色 / 32px 预览 / 全身拦截' {
    & (Join-Path $root 'test\ui-demo-e2e.ps1')
  }
  Run-Step 'AI 17 宫格进度 + 取消' {
    & (Join-Path $root 'test\ai-grid-e2e.ps1')
  }
  Run-Step '亮色 / 暗色主题切换' {
    & (Join-Path $root 'test\ui-theme-e2e.ps1')
  }
} else {
  Write-Host ''
  Write-Host '（浏览器端到端未跑：加 -Browser 开启）'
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
