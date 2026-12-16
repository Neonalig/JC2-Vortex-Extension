#Requires -Version 7.4
param([Parameter(Mandatory)][string]$GamePath)

& "$PSScriptRoot/build-fomods.ps1" -Configuration Release -Preview -GamePath $GamePath `
    -Project 'Panau Map Tools','Black Market Weapon Icons'
