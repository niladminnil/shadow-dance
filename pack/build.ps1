param(
    [string]$NodeExe = $env:OSSA_NODE,
    [string]$NodeLicense = $env:OSSA_NODE_LICENSE,
    [string]$WebView2Sdk = $env:OSSA_WEBVIEW2_SDK,
    [string]$Version = '0.3.14.0',
    [string]$OutDir = 'dist'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'build-common.ps1')
Build-OssaPackage -Product Desktop -PackRoot $PSScriptRoot -OutDir $OutDir -NodeExe $NodeExe -NodeLicense $NodeLicense -WebView2Sdk $WebView2Sdk -Version $Version
