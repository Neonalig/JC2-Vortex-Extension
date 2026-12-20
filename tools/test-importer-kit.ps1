#Requires -Version 7.2
<#
.SYNOPSIS
Reports every project importer whose ImporterKit.ps1 is missing or differs from the canonical kit.

.DESCRIPTION
Compares <Project>/importer/ImporterKit.ps1 in each sibling project against tools/importer-template/ImporterKit.ps1,
ignoring line endings. Exits with 1 when any copy differs or is missing.
#>
$ErrorActionPreference = 'Stop'
$workspace = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$canonical = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'importer-template/ImporterKit.ps1') -Raw) -replace '\r\n', "`n"
$failed = 0
foreach ($importer in Get-ChildItem -LiteralPath $workspace -Directory | ForEach-Object { Join-Path $_.FullName 'importer' }) {
    if (-not (Test-Path -LiteralPath (Join-Path $importer 'importer.json') -PathType Leaf)) { continue }
    $project = Split-Path (Split-Path $importer -Parent) -Leaf
    $kit = Join-Path $importer 'ImporterKit.ps1'
    if (-not (Test-Path -LiteralPath $kit -PathType Leaf)) {
        Write-Host "$project`: ImporterKit.ps1 is missing."
        ++$failed
    } elseif (((Get-Content -LiteralPath $kit -Raw) -replace '\r\n', "`n") -cne $canonical) {
        Write-Host "$project`: ImporterKit.ps1 differs from the canonical kit."
        ++$failed
    } else {
        Write-Host "$project`: current."
    }
}
if ($failed) { exit 1 }
