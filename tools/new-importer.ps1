#Requires -Version 7.2
<#
.SYNOPSIS
Adds an importer to a project from tools/importer-template.

.DESCRIPTION
Creates <Project>/importer with the canonical ImporterKit.ps1, a launcher, a sample Import-<Source><Thing>.ps1,
importer.json, README.txt and Build-ImporterZip.ps1, filled in for the source game. Leaves an existing importer
folder alone.

.EXAMPLE
./tools/new-importer.ps1 -Project 'Graphics Options' -Source JC3 -Game 'Just Cause 3' -AppId 225540 `
    -Marker 'archives_win64/game0.tab' -Thing 'Water Textures' -PackFolder 'AssetComposition/GraphicsOptions/WaterTextures'
#>
param(
    [Parameter(Mandatory)][string]$Project,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9]+$')][string]$Source,
    [Parameter(Mandatory)][string]$Game,
    [Parameter(Mandatory)][int]$AppId,
    [Parameter(Mandatory)][string]$Marker,
    [Parameter(Mandatory)][ValidatePattern('^[A-Z][A-Za-z0-9]*( [A-Z][A-Za-z0-9]*)*$')][string]$Thing,
    [Parameter(Mandatory)][string]$PackFolder,
    [string]$Singular = ($Thing -replace 's$', '')
)

$ErrorActionPreference = 'Stop'
$repo = Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) $Project
if (-not (Test-Path -LiteralPath (Join-Path $repo 'fomod.json') -PathType Leaf)) { throw "$Project has no fomod.json." }
$importer = Join-Path $repo 'importer'
if (Test-Path -LiteralPath $importer) { throw "$Project already has an importer folder." }
$manifest = Get-Content -LiteralPath (Join-Path $repo 'fomod.json') -Raw | ConvertFrom-Json
$tokens = [ordered]@{
    '__SOURCE__' = $Source
    '__THINGID__' = $Thing.Replace(' ', '')
    '__THINGFILE__' = $Thing.Replace(' ', '-')
    '__THINGSINGULAR__' = $Singular
    '__THINGLOWER__' = $Thing.ToLowerInvariant()
    '__THING__' = $Thing
    '__GAMEFILE__' = $Game.Replace(' ', '-')
    '__GAME__' = $Game
    '__APPID__' = "$AppId"
    '__MARKER__' = $Marker.Replace('\', '/')
    '__PACKFOLDER__' = $PackFolder.Replace('\', '/').TrimEnd('/')
    '__INFO__' = $Project.Replace(' ', '') + '.json'
    '__PREFIX__' = $Project.ToLowerInvariant().Replace(' ', '-')
    '__PARENT__' = $manifest.PSObject.Properties['name'] ? $manifest.name : $Project
}
$template = Join-Path $PSScriptRoot 'importer-template'
$null = New-Item -ItemType Directory -Path $importer
foreach ($file in Get-ChildItem -LiteralPath $template -File -Force) {
    $name = $file.Name
    $text = Get-Content -LiteralPath $file.FullName -Raw
    if ($file.Name -ne 'ImporterKit.ps1') {
        foreach ($token in $tokens.GetEnumerator()) {
            $name = $name.Replace($token.Key, $token.Value)
            $text = $text.Replace($token.Key, $token.Value)
        }
    }
    Set-Content -LiteralPath (Join-Path $importer $name) -Value $text -NoNewline -Encoding utf8
}
Write-Output $importer
