param(
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]*$')]
    [string]$PackageName = 'XML-Editor-Offline-win-x64'
)

$ErrorActionPreference = 'Stop'
$sourceDirectory = $PSScriptRoot
$outputDirectory = Join-Path $sourceDirectory 'dist'
$packageDirectory = Join-Path $outputDirectory $PackageName
$archivePath = Join-Path $outputDirectory ($PackageName + '.zip')
$runtimeDirectory = Join-Path $sourceDirectory 'runtime'
$runtimeFiles = @('node.exe', 'LICENSE', 'runtime-info.json')
$applicationFiles = @('시작.bat', 'server.js', 'index.html', 'app.js', 'style.css', 'README.md', '오프라인 실행 안내.txt')

if ((Test-Path -LiteralPath $packageDirectory) -or (Test-Path -LiteralPath $archivePath)) {
    throw 'Output already exists. Choose another -PackageName; existing files are never overwritten.'
}
foreach ($name in $applicationFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $sourceDirectory $name) -PathType Leaf)) { throw "Missing application file: $name" }
}
foreach ($name in $runtimeFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $runtimeDirectory $name) -PathType Leaf)) { throw "Missing bundled runtime file: $name" }
}
$runtimeInfo = Get-Content -LiteralPath (Join-Path $runtimeDirectory 'runtime-info.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$nodePath = Join-Path $runtimeDirectory 'node.exe'
if ((Get-FileHash -LiteralPath $nodePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $runtimeInfo.nodeSha256) { throw 'Bundled runtime checksum mismatch.' }
$actualVersion = & $nodePath --version
if (($LASTEXITCODE -ne 0) -or ($actualVersion -ne $runtimeInfo.version)) { throw 'Bundled runtime did not start with the expected version.' }

New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $packageDirectory | Out-Null
New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'runtime') | Out-Null
foreach ($name in $applicationFiles) { Copy-Item -LiteralPath (Join-Path $sourceDirectory $name) -Destination (Join-Path $packageDirectory $name) }
foreach ($name in $runtimeFiles) { Copy-Item -LiteralPath (Join-Path $runtimeDirectory $name) -Destination (Join-Path $packageDirectory 'runtime') }
$xmlFiles = @(Get-ChildItem -LiteralPath $sourceDirectory -File -Filter '*.xml' | Where-Object { $_.Name -ine '로그인전.xml' })
foreach ($file in $xmlFiles) { Copy-Item -LiteralPath $file.FullName -Destination $packageDirectory }

$manifest = @(Get-ChildItem -LiteralPath $packageDirectory -Recurse -File | Sort-Object FullName | ForEach-Object {
    [ordered]@{
        path = $_.FullName.Substring($packageDirectory.Length + 1).Replace('\', '/')
        size = $_.Length
        sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
})
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $packageDirectory 'manifest-sha256.json') -Encoding UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($packageDirectory, $archivePath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
$archiveHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath ($archivePath + '.sha256') -Value ($archiveHash + '  ' + [System.IO.Path]::GetFileName($archivePath)) -Encoding ASCII
[ordered]@{
    folder = $packageDirectory
    zip = $archivePath
    bytes = (Get-Item -LiteralPath $archivePath).Length
    sha256 = $archiveHash
    runtime = $actualVersion
    xmlFiles = $xmlFiles.Count
} | ConvertTo-Json
