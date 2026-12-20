#Requires -Version 7.2
# Packages this importer as a tool ZIP in releases/. See importer.json.
& (Join-Path $PSScriptRoot '../../Vortex Extension/tools/build-importer.ps1') -Project (Split-Path (Split-Path $PSScriptRoot -Parent) -Leaf) @args
