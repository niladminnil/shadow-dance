@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set PORT=8730
if not "%~1"=="" set PORT=%~1

where node >nul 2>nul
if not errorlevel 1 (
  echo 影舞 — 启动本地服务器 http://127.0.0.1:%PORT%/
  start "" http://127.0.0.1:%PORT%/
  node serve.mjs . %PORT%
  goto :eof
)

where python >nul 2>nul
if not errorlevel 1 (
  echo [i] 未找到 node，改用 Python 静态服务器。
  start "" http://127.0.0.1:%PORT%/
  python -m http.server %PORT% --bind 127.0.0.1
  goto :eof
)

where py >nul 2>nul
if not errorlevel 1 (
  echo [i] 未找到 node，改用 py 启动静态服务器。
  start "" http://127.0.0.1:%PORT%/
  py -3 -m http.server %PORT% --bind 127.0.0.1
  goto :eof
)

echo [!] 没有找到 Node.js 或 Python。
echo     安装 Node.js 18+ 后，在此目录执行：node serve.mjs . %PORT%
pause
