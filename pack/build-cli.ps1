param(
    [string]$NodeExe = $env:OSSA_NODE,
    [string]$NodeLicense = $env:OSSA_NODE_LICENSE,
    [string]$Version = '0.3.15.0',
    [string]$OutDir = 'dist'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'build-common.ps1')
Build-OssaPackage -Product CLI -PackRoot $PSScriptRoot -OutDir $OutDir -NodeExe $NodeExe -NodeLicense $NodeLicense -Version $Version
