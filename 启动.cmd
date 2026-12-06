@echo off
chcp 65001 >nul
title Cursor Studio · AI 套装模式
cd /d "%~dp0"

echo ==========================================
echo   Cursor Studio  AI 换姿势（本地模式）
echo ==========================================
echo.

if exist ".secrets\ai.key" (
  echo [OK] 已找到 .secrets\ai.key
) else (
  echo [!!] 没找到 .secrets\ai.key
  echo      请先创建： .secrets\ai.key ，内容是你的百炼 API Key
  echo      然后重新双击本文件。
  echo.
  pause
  exit /b 1
)

echo [..] 收紧密钥文件权限（只有当前用户可读）
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\secure-secrets.ps1" >nul 2>&1

where node >nul 2>nul
if errorlevel 1 (
  echo [!!] 没找到 node，请先安装 Node.js 22+
  pause
  exit /b 1
)

echo [..] 正在启动网关（同时把网页挂在 127.0.0.1:8787）
echo      每套 17 张，约 8.5 元；用完关掉这个黑窗口即可。
echo.

start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:8787/"

node server\gateway.js --port 8787 --provider qwen --model qwen-image-2.0-pro-2026-06-22 --root .
echo.
echo 网关已停止。
pause
