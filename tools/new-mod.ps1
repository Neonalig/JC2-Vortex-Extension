#Requires -Version 7.4
param(
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z][A-Za-z0-9]*( [A-Za-z0-9]+)*$')][string]$Name,
    [Parameter(Mandatory)][string]$Cover,
    [Parameter(Mandatory)][string]$Description,
    [Parameter(Mandatory)][string]$Category
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$coverPath = (Resolve-Path -LiteralPath $Cover).Path
node "$PSScriptRoot/fomod.js" --check-cover $coverPath
$root = New-Item -ItemType Directory -Path "$PSScriptRoot/../../$Name"
$id = 'JC2' + $Name.Replace(' ', '')
$settingsId = 'jc2.' + $Name.ToLowerInvariant().Replace(' ', '-')
foreach ($dir in 'src','tests','artwork') {
    New-Item -ItemType Directory "$root/$dir" | Out-Null
}
Copy-Item -LiteralPath $coverPath -Destination "$root/artwork/cover.png"
Copy-Item "$PSScriptRoot/../LICENSE" "$root/LICENSE"
foreach ($file in Get-ChildItem "$PSScriptRoot/template" -File -Recurse -Force) {
    $relative = [IO.Path]::GetRelativePath("$PSScriptRoot/template", $file.FullName).Replace('PluginId', $id).Replace('mod.id', $settingsId)
    (Get-Content -Raw -LiteralPath $file.FullName).Replace('PluginId', $id).Replace('mod.id', $settingsId).Replace('Mod Title', $Name) |
        Set-Content -LiteralPath "$root/$relative" -NoNewline
}
$config = Get-Content "$root/fomod.json" -Raw | ConvertFrom-Json
$config.category = $Category
$config.description = $Description
$config | ConvertTo-Json -Depth 12 | Set-Content "$root/fomod.json"
git -C $root.FullName init -b main
Write-Output $root.FullName
