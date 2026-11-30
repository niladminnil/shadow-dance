@echo off
rem Shadow Dance CLI launcher
setlocal
set "NODE=%ANIMCLI_NODE%"
if "%NODE%"=="" (
  where node >nul 2>nul
  if not errorlevel 1 set "NODE=node"
)
if "%NODE%"=="" (
  set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-plugin-desktop-primary-runtime\dependencies\node\bin\node.exe"
)
if not exist "%NODE%" (
  echo animcli: node.exe not found. set ANIMCLI_NODE=^<path^>
  exit /b 2
)
"%NODE%" "%~dp0cli\animcli.mjs" %*
exit /b %errorlevel%
