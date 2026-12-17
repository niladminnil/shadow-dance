function Resolve-PackPath([string]$Path, [string]$BaseDir) {
    if ([IO.Path]::IsPathRooted($Path)) { return [IO.Path]::GetFullPath($Path) }
    return [IO.Path]::GetFullPath((Join-Path $BaseDir $Path))
}

function Copy-AppInput([string]$Root, [string]$Stage, [string]$RelativePath) {
    $inputPath = Join-Path $Root $RelativePath
    $item = Get-Item -LiteralPath $inputPath -Force
    if ($item.PSIsContainer) { throw "Package input must be a file: $inputPath" }
    $source = $item
    while ($source -and $source.FullName.Length -gt $Root.Length) {
        if ($source.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Package input must not be a reparse point: $($source.FullName)"
        }
        $source = if ($source.PSIsContainer) { $source.Parent } else { $source.Directory }
    }
    $destination = Join-Path $Stage $RelativePath
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
    Copy-Item -LiteralPath $inputPath -Destination $destination
}

function Get-AppInputs([string]$Root, [string]$Product) {
    'index.html', 'serve.mjs', 'assets\logo-64.png', 'assets\aurora-mist.png',
    'samples\LICENSE.md',
    'samples\paper-robot\paper-robot.json', 'samples\paper-robot\paper-robot.atlas', 'samples\paper-robot\paper-robot.png',
    'samples\tide-lantern\tide-lantern.json', 'samples\tide-lantern\tide-lantern.atlas', 'samples\tide-lantern\tide-lantern.png'

    # The editor dynamically loads modules. Keep the source modules and styles, not
    # data dumps, screenshots, nested scratch directories or test-only helpers.
    $sourceTypes = @('.js', '.mjs', '.css')
    foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $Root 'src') -Recurse -File)) {
        $relative = $file.FullName.Substring($Root.Length + 1)
        if ($sourceTypes -contains $file.Extension -and $relative -notmatch '(?:^|[\\/])(?:\.|node_modules(?:[\\/]|$))' -and
            $relative -ne 'src\agent\secret-store.js') {
            $relative
        }
    }

    'src\ui\monitor.html'
    if ($Product -eq 'CLI') {
        'cli\animcli.mjs', 'cli\instance.mjs', 'cli\dst-check.mjs', 'host\animsrv.mjs', 'mcp\ossa-mcp.mjs',
        'src\agent\ui.html', 'runtime\ossa-runtime.js', 'runtime\README.md'
    } else {
        'tools\smoke.html', 'samples\test_figure.svg', 'samples\test.fla', 'samples\test.psd',
        'samples\test_vector_flate.pdf', 'samples\test_image.pdf', 'samples\test_shapes.cdr'
    }
}

function Add-PackageEntry($Archive, [string]$Source, [string]$Name) {
    $entry = $Archive.CreateEntry($Name, [IO.Compression.CompressionLevel]::Optimal)
    $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
    $inputStream = [IO.File]::OpenRead($Source)
    try {
        $outputStream = $entry.Open()
        try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
    } finally { $inputStream.Dispose() }
}

function Build-OssaPackage {
    param(
        [ValidateSet('Desktop', 'CLI')][string]$Product,
        [string]$PackRoot,
        [string]$OutDir,
        [string]$NodeExe,
        [string]$NodeLicense,
        [string]$WebView2Sdk,
        [ValidatePattern('^\d+(\.\d+){1,3}$')][string]$Version
    )
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Add-Type -AssemblyName System.IO.Compression
    $root = Split-Path -Parent $PackRoot
    $destination = Resolve-PackPath $OutDir $root
    if (-not $NodeExe) { $NodeExe = (Get-Command node.exe -ErrorAction Stop).Source }
    $node = (Get-Item -LiteralPath $NodeExe).FullName
    $nodeInfo = & $node -p "process.arch + ':' + process.versions.node.split('.')[0]"
    if ($LASTEXITCODE -ne 0 -or $nodeInfo -notmatch '^x64:(\d+)$' -or [int]$Matches[1] -lt 22) {
        throw 'A Windows x64 Node.js 22+ executable is required.'
    }
    if (-not $NodeLicense) {
        $nodeDir = Split-Path -Parent $node
        $NodeLicense = @((Join-Path $nodeDir 'LICENSE'), (Join-Path $nodeDir '..\LICENSE')) |
            Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    }
    if (-not $NodeLicense) { throw 'Pass the bundled Node version license with -NodeLicense or OSSA_NODE_LICENSE.' }
    $nodeLicensePath = (Get-Item -LiteralPath $NodeLicense).FullName
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) { throw ".NET Framework C# compiler not found: $csc" }

    $tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
    $staging = Join-Path $tempBase ('ossa-package-' + [Guid]::NewGuid().ToString('N'))
    $payload = Join-Path $staging 'payload'
    $release = Join-Path $staging 'release'
    [IO.Directory]::CreateDirectory($payload) | Out-Null
    [IO.Directory]::CreateDirectory($release) | Out-Null

    try {
        foreach ($input in (Get-AppInputs $root $Product)) { Copy-AppInput $root $payload $input }

        $appZip = Join-Path $staging 'app.zip'
        $appArchive = [IO.Compression.ZipFile]::Open($appZip, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($file in (Get-ChildItem -LiteralPath $payload -Recurse -File -Force | Sort-Object FullName)) {
                $name = $file.FullName.Substring($payload.Length + 1).Replace('\', '/')
                Add-PackageEntry $appArchive $file.FullName $name
            }
        } finally {
            $appArchive.Dispose()
        }

        $nodeZip = Join-Path $staging 'node.zip'
        $nodeArchive = [IO.Compression.ZipFile]::Open($nodeZip, [IO.Compression.ZipArchiveMode]::Create)
        try { Add-PackageEntry $nodeArchive $node 'node.exe' } finally { $nodeArchive.Dispose() }

        $parts = @($Product, $Version, (Get-FileHash -LiteralPath $appZip -Algorithm SHA256).Hash, (Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256).Hash)
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $identity = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($parts -join '|')))).Replace('-', '').ToLowerInvariant() }
        finally { $sha.Dispose() }
        $idFile = Join-Path $staging 'payload-id.txt'
        [IO.File]::WriteAllText($idFile, $identity)
        $versionFile = Join-Path $staging 'assembly-version.cs'
        $versionSource = '[assembly: System.Reflection.AssemblyVersion("{0}")]' -f $Version
        $versionSource += [Environment]::NewLine + ('[assembly: System.Reflection.AssemblyFileVersion("{0}")]' -f $Version)
        $assemblyTitle = if ($Product -eq 'Desktop') { 'Shadow Dance' } else { 'animcli' }
        $versionSource += [Environment]::NewLine + ('[assembly: System.Reflection.AssemblyTitle("{0}")]' -f $assemblyTitle)
        $versionSource += [Environment]::NewLine + '[assembly: System.Reflection.AssemblyProduct("Shadow Dance")]'
        [IO.File]::WriteAllText($versionFile, $versionSource)

        $target = '/target:exe'
        $name = 'animcli.exe'
        $launcher = 'animcli-launcher.cs'
        $references = @('/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll')
        $desktopSources = @()
        if ($Product -eq 'Desktop') {
            $target = '/target:winexe'
            $name = 'Shadow Dance.exe'
            $launcher = 'launcher.cs'
            if (-not $WebView2Sdk) {
                $WebView2Sdk = Join-Path $PackRoot '_deps\wv2-1.0.2903.40'
                if (-not (Test-Path -LiteralPath $WebView2Sdk -PathType Container)) { $WebView2Sdk = Join-Path $PackRoot '_deps\wv2' }
            }
            $wv2 = (Get-Item -LiteralPath $WebView2Sdk).FullName
            foreach ($relative in @('lib\net462\Microsoft.Web.WebView2.Core.dll', 'lib\net462\Microsoft.Web.WebView2.WinForms.dll', 'runtimes\win-x64\native\WebView2Loader.dll')) {
                $dll = (Get-Item -LiteralPath (Join-Path $wv2 $relative)).FullName
                Copy-Item -LiteralPath $dll -Destination $release
                if ($relative.StartsWith('lib\')) { $references += "/r:$dll" }
            }
            foreach ($notice in @('LICENSE.txt', 'NOTICE.txt')) {
                $source = Join-Path $wv2 $notice
                if (Test-Path -LiteralPath $source -PathType Leaf) {
                    Copy-Item -LiteralPath $source -Destination (Join-Path $release ('WebView2-' + $notice))
                }
            }
            $references += @('/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Security.dll',
                '/r:System.Web.Extensions.dll', ('/win32manifest:' + (Join-Path $PackRoot 'app.manifest')))
            $desktopSources += Join-Path $PackRoot 'desktop-preferences.cs'
            Copy-Item -LiteralPath (Join-Path $PackRoot 'README.txt') -Destination $release
        }
        Copy-Item -LiteralPath $nodeLicensePath -Destination (Join-Path $release 'node-LICENSE.txt')
        $outputExe = Join-Path $release $name
        $compilerArgs = @('/nologo', $target, '/optimize+', '/platform:x64', '/codepage:65001', "/out:$outputExe",
            "/resource:$appZip,app.zip", "/resource:$nodeZip,node.zip", "/resource:$idFile,payload-id",
            ('/win32icon:' + (Join-Path $PackRoot 'icon.ico')), (Join-Path $PackRoot $launcher),
            (Join-Path $PackRoot 'package-runtime.cs'), $versionFile)
        & $csc @compilerArgs @references @desktopSources
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $outputExe -PathType Leaf)) {
            throw "C# compilation failed (exit $LASTEXITCODE)"
        }

        [IO.Directory]::CreateDirectory($destination) | Out-Null
        foreach ($file in (Get-ChildItem -LiteralPath $release -File | Where-Object { $_.Name -ne $name })) {
            Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $destination $file.Name) -Force
        }
        $final = Join-Path $destination $name
        Copy-Item -LiteralPath $outputExe -Destination $final -Force
        Write-Output "$Product package: $final"
        Write-Output "Embedded payload SHA-256: $identity"
    } finally {
        $expectedParent = Split-Path -Parent ([IO.Path]::GetFullPath($staging))
        if ($expectedParent -eq $tempBase -and (Split-Path -Leaf $staging) -match '^ossa-package-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $staging -Force -Recurse
        }
    }
}
