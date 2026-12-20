#Requires -Version 7.2
<#
.SYNOPSIS
Builds a __PARENT__ __THINGLOWER__ pack from __GAME__.

.DESCRIPTION
Reads the __THINGLOWER__ from your __GAME__ install, converts them for __PARENT__ and writes an installable ZIP for
Vortex. The ZIP contains files from your copy of __GAME__: keep it local.
#>
[CmdletBinding()]
param(
    [string]$GamePath,
    [string]$OutputPath,
    [string]$VortexPath,
    [switch]$InstallInVortex,
    [switch]$Unattended
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'This importer requires Windows.' }
. (Join-Path $PSScriptRoot 'ImporterKit.ps1')
$modInfo = Read-ImporterInfo '__INFO__'

$packFolder = '__PACKFOLDER__/__SOURCE__'
$hasGame = { param($path) Test-Path -LiteralPath (Join-Path $path '__MARKER__') -PathType Leaf }
# TODO: List each source file with the SHA-256 of the verified copy.
$sources = @(
    @{ Path = '__MARKER__'; Sha256 = '0000000000000000000000000000000000000000000000000000000000000000' }
)

if (-not $OutputPath) { $OutputPath = "$($modInfo.package)-__SOURCE__-__THINGFILE__-$($modInfo.version).zip" }
$OutputPath = Resolve-ImportOutput $OutputPath

Write-Host "$($modInfo.name) - __SOURCE__ __THINGSINGULAR__ Importer"
$game = Resolve-GameInstallation '__GAME__' $GamePath (Select-GameInstallations (Find-SteamInstallations __APPID__) $hasGame) `
    $hasGame 'GamePath' 'No __GAME__ files found in {0}.' $Unattended
Write-Host "__GAME__: $game"

$scratch = New-ImportScratch '__PREFIX__'
try {
    Write-Host 'Converting the __SOURCE__ __THINGLOWER__...'
    $package = Join-Path $scratch 'package'
    $target = Join-Path $package $packFolder
    $null = New-Item -ItemType Directory -Path $target -Force
    for ($i = 0; $i -lt $sources.Count; ++$i) {
        $source = $sources[$i]
        Write-Host "[$($i + 1)/$($sources.Count)] $($source.Path)"
        Write-Progress -Activity 'Converting __THINGLOWER__' -Status $source.Path -PercentComplete (100 * $i / $sources.Count)
        $file = Join-Path $game $source.Path
        Assert-Sha256 $file $source.Sha256 "$($source.Path) does not match the verified __SOURCE__ file."
        # TODO: Convert the source into the files __PARENT__ reads, inside $target.
    }
    Write-Progress -Activity 'Converting __THINGLOWER__' -Completed
    # TODO: Draw the preview from a converted image that shows the pack, and name the source game's publisher as the author.
    $image = Write-PackImage $target @((Join-Path $PSScriptRoot 'cover.png'))
    Write-PackInfo $target '__GAME__' $modInfo.version '' "Imported from the user's __GAME__ install" `
        'Personal use only. Do not redistribute.' '' '__THING__ from __GAME__.' $image
    Write-PackFomod $package "$($modInfo.name) - __SOURCE__ __THING__" $modInfo.author $modInfo.version `
        "__THING__ from __GAME__. Requires $($modInfo.name) $($modInfo.version) or later." `
        $modInfo.category $modInfo.name $modInfo.version @($packFolder) (Join-Path $PSScriptRoot 'cover.png')
    Write-Host "Creating $(Split-Path $OutputPath -Leaf)..."
    Write-LocalImportPackage $package $OutputPath
    Write-Host 'Built the __SOURCE__ __THINGLOWER__ ZIP.'
    Write-Host $OutputPath
} finally {
    Remove-ImportScratch $scratch '__PREFIX__'
}
Install-ImportPackage $OutputPath "$($modInfo.name) $($modInfo.version) or later" $VortexPath $InstallInVortex $Unattended
