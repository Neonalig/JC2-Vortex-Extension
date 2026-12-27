#Requires -Version 7.2
<#
.SYNOPSIS
Packages a project's importer as a tool ZIP in its releases folder.

.DESCRIPTION
Reads <Project>/importer/importer.json, copies the listed files with the project's cover and LICENSE, writes the parent
metadata file and README.txt, and zips them as <package>-<title>-<version>.zip. Stops when the importer's
ImporterKit.ps1 differs from the canonical copy in tools/importer-template.
#>
param(
    [Parameter(Mandatory)][string]$Project,
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$repo = Join-Path $workspace $Project
$importer = Join-Path $repo 'importer'
$config = Get-Content -LiteralPath (Join-Path $importer 'importer.json') -Raw | ConvertFrom-Json
$kitText = { param($path) (Get-Content -LiteralPath $path -Raw) -replace '\r\n', "`n" }
if ((& $kitText (Join-Path $importer 'ImporterKit.ps1')) -cne (& $kitText (Join-Path $PSScriptRoot 'importer-template/ImporterKit.ps1'))) {
    throw "$Project/importer/ImporterKit.ps1 differs from tools/importer-template/ImporterKit.ps1. Copy the canonical kit first."
}

$cmake = Get-Content -LiteralPath (Join-Path $repo 'CMakeLists.txt') -Raw
$version = if ($config.PSObject.Properties['versionFile']) {
    (Get-Content -LiteralPath (Join-Path $importer $config.versionFile) -Raw).Trim()
} else {
    [regex]::Match($cmake, 'project\([^)]*VERSION (\d+\.\d+\.\d+)').Groups[1].Value
}
if ($version -cnotmatch '^\d+\.\d+\.\d+$') { throw "Could not read the $Project version." }
$manifest = Get-Content -LiteralPath (Join-Path $repo 'fomod.json') -Raw | ConvertFrom-Json
$author = $manifest.author ?? (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../info.json') -Raw | ConvertFrom-Json).author
if ($author -isnot [string] -or !$author.Trim()) { throw 'Expected a mod author' }
$name = $manifest.PSObject.Properties['name'] ? $manifest.name : $Project
$package = $manifest.PSObject.Properties['package'] ? $manifest.package : ($name -replace ' ', '-')
$archive = "$package-$($config.title -replace ' ', '-')"

$stage = Join-Path ([IO.Path]::GetTempPath()) ('importer-build-' + [Guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $stage
try {
    foreach ($file in @($config.files) + 'ImporterKit.ps1') {
        $target = Join-Path $stage $file
        $null = New-Item -ItemType Directory -Path (Split-Path $target -Parent) -Force
        Copy-Item -LiteralPath (Join-Path $importer $file) -Destination $target -Recurse
    }
    Copy-Item -LiteralPath (Join-Path $repo 'artwork/cover.png') -Destination $stage
    Copy-Item -LiteralPath (Join-Path $repo 'LICENSE') -Destination $stage
    if ($config.PSObject.Properties['info']) {
        [ordered]@{ name = $name; package = $package; version = $version; author = $author; category = $manifest.category } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage $config.info) -Encoding utf8
    }
    if ($config.PSObject.Properties['readme']) {
        $text = (Get-Content -LiteralPath (Join-Path $importer $config.readme) -Raw).TrimEnd() -replace '\r?\n', "`r`n"
        $text.Replace('{name}', $name).Replace('{version}', $version).Replace('{package}', $package) |
            Set-Content -LiteralPath (Join-Path $stage 'README.txt') -Encoding utf8
    }
    if (-not $OutputPath) { $OutputPath = Join-Path $repo "releases/$archive-$version.zip" }
    $OutputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
    $null = New-Item -ItemType Directory -Path (Split-Path $OutputPath -Parent) -Force
    Remove-Item -LiteralPath $OutputPath -ErrorAction SilentlyContinue
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $OutputPath
    Write-Output $OutputPath
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
