param(
    [ValidatePattern('^\d+\.\d+\.\d+\.\d+$')][string]$Version = '1.0.2903.40',
    [string]$PackagePath
)
$ErrorActionPreference = 'Stop'
$deps = Join-Path $PSScriptRoot '_deps'
$directory = Join-Path $deps ('wv2-' + $Version)
$files = @('lib\net462\Microsoft.Web.WebView2.Core.dll', 'lib\net462\Microsoft.Web.WebView2.WinForms.dll',
    'runtimes\win-x64\native\WebView2Loader.dll', 'LICENSE.txt', 'NOTICE.txt')
$missing = @($files | Where-Object { -not (Test-Path -LiteralPath (Join-Path $directory $_) -PathType Leaf) })
if ($missing.Count -eq 0) {
    Write-Output "WebView2 SDK: $directory"
    return
}
[IO.Directory]::CreateDirectory($deps) | Out-Null
$temporary = Join-Path $deps ('prepare-wv2-' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($temporary) | Out-Null
try {
    if ($PackagePath) {
        $archive = (Get-Item -LiteralPath $PackagePath).FullName
    } else {
        $archive = Join-Path $temporary 'webview2.zip'
        $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$Version/microsoft.web.webview2.$Version.nupkg"
        Invoke-WebRequest -Uri $uri -OutFile $archive -UseBasicParsing -TimeoutSec 120
    }
    $expanded = Join-Path $temporary 'sdk'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $sdk = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($relative in $files) {
            $entry = $sdk.GetEntry($relative.Replace('\', '/'))
            if (-not $entry) { throw "SDK file missing: $relative" }
            $target = Join-Path $expanded $relative
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target)
        }
    } finally {
        $sdk.Dispose()
    }
    if (Test-Path -LiteralPath $directory -PathType Container) {
        foreach ($relative in $missing) {
            $target = Join-Path $directory $relative
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
            [IO.File]::Copy((Join-Path $expanded $relative), $target)
        }
    } else {
        [IO.Directory]::Move($expanded, $directory)
    }
    Write-Output "WebView2 SDK: $directory"
} finally {
    if ((Split-Path -Parent ([IO.Path]::GetFullPath($temporary))) -eq $deps -and (Split-Path -Leaf $temporary) -match '^prepare-wv2-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $temporary -Recurse -Force
    }
}
