# 实测 install.ps1（无副作用版）
#
# 做法：在生成的安装脚本前面注入一层内存桩，把 New-ItemProperty / Get-ItemProperty /
# Test-Path 对 HKCU: 的调用重定向到一个哈希表，运行结束后 dump 成 JSON 供断言。
# 这样注册表逻辑（JSON 解析、动态属性、路径拼接、方案串组装、缺槽分支）全部真实执行，
# 但一个真实注册表键都不会被碰。

$ErrorActionPreference = 'Stop'
$OUT = Join-Path $PSScriptRoot 'out'
$THEME = Join-Path $OUT 'theme-test'
$DUMP = Join-Path $OUT 'reg-dump.json'
$All = @('Arrow','Help','AppStarting','Wait','Crosshair','IBeam','NWPen','No',
         'SizeNS','SizeWE','SizeNWSE','SizeNESW','SizeAll','UpArrow','Hand','Pin','Person')

$results = @()
function Check([string]$name, [bool]$cond, [string]$extra) {
  if ($cond) { $script:results += ('PASS ' + $name + $(if ($extra) { ' | ' + $extra } else { '' })) }
  else       { $script:results += ('FAIL ' + $name + $(if ($extra) { ' | ' + $extra } else { '' })) }
}

$SHIM = @'
# ---- 测试桩：把 HKCU: 的读写收进内存 ----
$script:RegStore = @{}
function Test-Path {
  param([string]$Path)
  if ($Path -like 'HKCU:*') { return $script:RegStore.ContainsKey($Path) }
  return Microsoft.PowerShell.Management\Test-Path -Path $Path
}
function New-Item {
  param([string]$Path, [switch]$Force, $ItemType)
  if ($Path -like 'HKCU:*') {
    if (-not $script:RegStore.ContainsKey($Path)) { $script:RegStore[$Path] = [ordered]@{} }
    return
  }
  Microsoft.PowerShell.Management\New-Item -Path $Path -ItemType Directory -Force:$Force | Out-Null
}
function New-ItemProperty {
  param([string]$Path, [string]$Name, $Value, $PropertyType, [switch]$Force)
  if ($Path -like 'HKCU:*') {
    if (-not $script:RegStore.ContainsKey($Path)) { $script:RegStore[$Path] = [ordered]@{} }
    $script:RegStore[$Path][$Name] = [string]$Value
    return
  }
  Microsoft.PowerShell.Management\New-ItemProperty -Path $Path -Name $Name -Value $Value -PropertyType $PropertyType -Force:$Force
}
function Get-ItemProperty {
  param([string]$Path, [string]$Name)
  if ($Path -like 'HKCU:*') {
    if (-not $script:RegStore.ContainsKey($Path)) { return $null }
    return $script:RegStore[$Path]
  }
  return Microsoft.PowerShell.Management\Get-ItemProperty -Path $Path
}
# ---- 桩结束 ----
'@

function Build-Theme([string[]]$slots, [string]$name) {
  if (Test-Path $THEME) { Remove-Item $THEME -Recurse -Force }
  New-Item -ItemType Directory -Force -Path (Join-Path $THEME 'Cursors') | Out-Null
  $map = [ordered]@{}
  foreach ($id in $slots) {
    $isAni = ($id -eq 'Wait')
    $file = if ($isAni) { $id + '.ani' } else { $id + '.cur' }
    $src = if ($isAni) { Join-Path $OUT 'spin.ani' } else { Join-Path $OUT 'single32.cur' }
    Copy-Item $src (Join-Path $THEME ('Cursors\' + $file))
    $map[$id] = $file
  }
  $json = @{ name = $name; slots = $map } | ConvertTo-Json -Depth 6
  [IO.File]::WriteAllText((Join-Path $THEME 'scheme.json'), $json, (New-Object System.Text.UTF8Encoding($false)))

  $ps = [IO.File]::ReadAllText((Join-Path $OUT 'install.ps1'))
  $ps = $ps.Replace('function Apply-Cursors { [void][CursorStudio.Native]::SystemParametersInfo(0x0057, 0, [IntPtr]::Zero, 0) }',
                    'function Apply-Cursors { Write-Host "(测试桩：跳过 SPI_SETCURSORS)" }')
  if ($ps.IndexOf('测试桩') -lt 0) { throw '没能替换 Apply-Cursors' }
  # param() 只能是脚本第一条语句，拼到 shim 后面会失效 —— 去掉它
  $ps = $ps -replace '(?m)^param\(\[switch\]\$Uninstall\)[\r\n]*', ''

  $dumpCode = "`n`$script:RegStore | ConvertTo-Json -Depth 8 | Set-Content -Path '" +
              $DUMP + "' -Encoding UTF8`n"
  $full = $SHIM + "`n" + $ps + $dumpCode
  [IO.File]::WriteAllText((Join-Path $THEME 'install-test.ps1'), $full, (New-Object System.Text.UTF8Encoding($true)))
}

# Windows PowerShell 5.1 没有 ConvertFrom-Json -AsHashtable，所以自己递归转成哈希表。
function ConvertTo-HashtableDeep($obj) {
  if ($null -eq $obj) { return $null }
  if ($obj -is [string] -or $obj -is [ValueType]) { return $obj }
  if ($obj -is [System.Collections.IDictionary]) {
    $h = @{}
    foreach ($k in $obj.Keys) { $h[[string]$k] = ConvertTo-HashtableDeep $obj[$k] }
    return $h
  }
  if ($obj -is [pscustomobject]) {
    $h = @{}
    foreach ($p in $obj.PSObject.Properties) { $h[$p.Name] = ConvertTo-HashtableDeep $p.Value }
    return $h
  }
  return $obj
}

function Invoke-Installer([string]$localAppData) {
  $env:LOCALAPPDATA = $localAppData
  if (Test-Path $DUMP) { Remove-Item $DUMP -Force }
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $out = & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $THEME 'install-test.ps1') 2>&1 | Out-String
  $store = @{}
  if (Test-Path $DUMP) {
    $store = ConvertTo-HashtableDeep (Get-Content $DUMP -Raw -Encoding UTF8 | ConvertFrom-Json)
  }
  return @{ out = $out; store = $store }
}

# ---------------- 用例 A：只绑 3 个槽位 ----------------
$tmpA = Join-Path $OUT 'localappdata-a'
if (Test-Path $tmpA) { Remove-Item $tmpA -Recurse -Force }
New-Item -ItemType Directory -Force -Path $tmpA | Out-Null

Build-Theme @('Arrow','Wait','Hand') '测试方案A'
Write-Host '--- 用例 A 输出 ---'
$rA = Invoke-Installer $tmpA
Write-Host $rA.out.Trim()

$destA = Join-Path $tmpA 'Cursors\测试方案A'
Check 'A: 复制了 3 个文件' ((Get-ChildItem $destA -File).Count -eq 3) ((Get-ChildItem $destA -File).Name -join ',')

$cursorsKey = 'HKCU:\Control Panel\Cursors'
$kv = $rA.store[$cursorsKey]
Write-Host '--- 用例 A 内存注册表 ---'
if ($kv) { $kv.GetEnumerator() | ForEach-Object { Write-Host ('   ' + $_.Key + ' = ' + $_.Value) } }
Check 'A: Arrow 指向复制后的文件' ($kv -and $kv['Arrow'] -eq (Join-Path $destA 'Arrow.cur')) ($kv['Arrow'])
Check 'A: Wait 指向 .ani' ($kv -and $kv['Wait'] -eq (Join-Path $destA 'Wait.ani')) ($kv['Wait'])
Check 'A: Hand 指向 .cur' ($kv -and $kv['Hand'] -eq (Join-Path $destA 'Hand.cur')) ($kv['Hand'])
Check 'A: 只写了 3 个槽位（+默认值）' ($kv -and (@($kv.Keys | Where-Object { $_ -in $All }).Count -eq 3)) (@($kv.Keys -join ','))
Check 'A: 未绑满时不注册方案' (-not $rA.store.ContainsKey($cursorsKey + '\Schemes'))
Check 'A: 输出提示跳过方案' ($rA.out.IndexOf('跳过') -ge 0)

# ---------------- 用例 B：17 个全绑 ----------------
$tmpB = Join-Path $OUT 'localappdata-b'
if (Test-Path $tmpB) { Remove-Item $tmpB -Recurse -Force }
New-Item -ItemType Directory -Force -Path $tmpB | Out-Null

Build-Theme $All '测试方案B'
Write-Host ''
Write-Host '--- 用例 B 输出 ---'
$rB = Invoke-Installer $tmpB
Write-Host $rB.out.Trim()

$destB = Join-Path $tmpB 'Cursors\测试方案B'
Check 'B: 17 个文件都复制了' ((Get-ChildItem $destB -File).Count -eq 17) ((Get-ChildItem $destB -File).Count.ToString())

$scheme = $rB.store[($cursorsKey + '\Schemes')]['测试方案B']
Write-Host '--- 用例 B 方案串 ---'
Write-Host ('   ' + $scheme)
$parts = @()
if ($scheme) { $parts = $scheme -split ',' }
Check 'B: 方案串 17 段' ($parts.Count -eq 17) ('parts=' + $parts.Count)
if ($parts.Count -eq 17) {
  Check 'B: 第 1 段 Arrow.cur'   ($parts[0]  -match 'Arrow\.cur$')  $parts[0]
  Check 'B: 第 4 段 Wait.ani'    ($parts[3]  -match 'Wait\.ani$')   $parts[3]
  Check 'B: 第 17 段 Person.cur' ($parts[16] -match 'Person\.cur$') $parts[16]
  Check 'B: 每段都是绝对路径' (@($parts | Where-Object { -not [IO.Path]::IsPathRooted($_) }).Count -eq 0)
  Check 'B: 没有任何空段' (@($parts | Where-Object { $_ -eq '' }).Count -eq 0)
}
$kvB = $rB.store[$cursorsKey]
Check 'B: 默认值写入方案名' ($kvB['(default)'] -eq '测试方案B') $kvB['(default)']
Check 'B: Scheme Source = 2' ($kvB['Scheme Source'] -eq '2') $kvB['Scheme Source']
Check 'B: 17 个槽位都写了' (@($kvB.Keys | Where-Object { $_ -in $All }).Count -eq 17)

# ---------------- 汇总 ----------------
Write-Host ''
Write-Host '==== 安装脚本实测 ===='
$results | ForEach-Object { Write-Host ('  ' + $_) }
$fails = @($results | Where-Object { $_ -like 'FAIL*' }).Count
if ($fails -gt 0) {
  Write-Host ("`n共 " + $fails + ' 项失败')
  exit 1
}
Write-Host "`n全部通过"
