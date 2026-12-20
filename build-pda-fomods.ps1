#Requires -Version 7.4
param([Parameter(Mandatory)][string]$GamePath)
$ErrorActionPreference = 'Stop'

$projects = Get-ChildItem -Directory (Split-Path $PSScriptRoot) | Where-Object {
    $file = Join-Path $_.FullName 'fomod.json'
    (Test-Path -LiteralPath $file) -and (Get-Content -Raw -LiteralPath $file | ConvertFrom-Json).build.kind -eq 'pda'
} | ForEach-Object Name
& "$PSScriptRoot/build-fomods.ps1" -Configuration Release -GamePath $GamePath -Project $projects
