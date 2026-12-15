#Requires -Version 7.4
param([Parameter(Mandatory)][string]$GamePath)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$game = (Resolve-Path -LiteralPath $GamePath).Path
$version = '0.1.1-preview'
Push-Location (Split-Path $PSScriptRoot)
try {
    $map = 'Panau Map Tools'
    $weapons = 'Black Market Weapon Icons'
    $run = New-Item -ItemType Directory -Force "$map/build/fomod/$([guid]::NewGuid())"
    $mapAsset = "$run/map/dropzone/PanauMapTools/gui/pda.blz"
    $weaponAsset = "$run/weapons/dropzone/BlackMarketWeaponIcons/gui/pda.blz"
    $combinedAsset = "$run/combined/dropzone/PanauMapToolsAndWeaponIcons/gui/pda.blz"
    foreach ($asset in $mapAsset, $weaponAsset, $combinedAsset) {
        New-Item -ItemType Directory -Force (Split-Path $asset) | Out-Null
    }
    python "$map/Build-MapTools.py" $game $mapAsset
    python "$weapons/Build-WeaponIcons.py" $game $weaponAsset
    python "$weapons/Build-WeaponIcons.py" $game $combinedAsset --source $mapAsset

    $packages = @(
        @{ Repo = $map; Stage = 'map'; Id = 'JC2-Panau-Map-Tools' }
        @{ Repo = $weapons; Stage = 'weapons'; Id = 'JC2-Black-Market-Weapon-Icons' }
        @{ Repo = $map; Stage = 'combined'; Id = 'JC2-Panau-Map-Tools-and-Weapon-Icons' }
    )
    foreach ($pack in $packages) {
        $stage = "$run/$($pack.Stage)"
        $package = "$stage-package"
        $archive = "$run/$($pack.Id)-$version.zip"
        node "$PSScriptRoot/tools/fomod.js" --assets $pack.Repo $stage $package $pack.Id $version
        Compress-Archive "$package/*" -DestinationPath $archive
        & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $archive
        Move-Item -LiteralPath $archive -Destination "$($pack.Repo)/releases" -Force
    }
} finally {
    Pop-Location
}
