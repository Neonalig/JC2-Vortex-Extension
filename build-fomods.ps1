#Requires -Version 7.4
param(
    [ValidateSet('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control','Grapple Aim Assist')]
    [string[]]$Project = @('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control','Grapple Aim Assist'),
    [ValidateSet('Release', 'Debug')]
    [string]$Configuration,
    [string]$Schema
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if (-not $Configuration) {
    throw 'Choose one build configuration with -Configuration Debug or -Configuration Release.'
}

$schemaPath = if ($Schema) { (Resolve-Path -LiteralPath $Schema).Path }
Push-Location (Split-Path $PSScriptRoot)
try {
    foreach ($repo in $Project) {
        $build = "$repo/build/vortex-$($Configuration.ToLowerInvariant())"
        cmake -S $repo -B $build -A Win32 -DBUILD_TESTING=ON "-DCMAKE_CONFIGURATION_TYPES=$Configuration"
        cmake --build $build --config $Configuration -- /m:1 /nr:false
        ctest --test-dir $build -C $Configuration --output-on-failure
        $run = "$build/$([guid]::NewGuid())"
        cmake --install $build --config $Configuration --prefix "$run/stage"
        $version = (Select-String "^CMAKE_PROJECT_VERSION:STATIC=(.+)$" "$build/CMakeCache.txt").Matches[0].Groups[1].Value
        $packageVersion = if ($Configuration -eq 'Debug') { "$version-preview" } else { $version }
        $name = (Get-Item "$run/stage/*.asi").BaseName
        if ($repo -eq 'Parachute Momentum Fix') { $name = 'JC2-Parachute-Improvements' }
        if ($repo -eq 'Wingsuit') { $name = 'JC2-Wingsuit' }
        New-Item -ItemType Directory -Force "$repo/releases" | Out-Null
        node "$PSScriptRoot/tools/fomod.js" $repo "$run/stage" "$run/package" $name $packageVersion
        $zip = "$run/$name-$packageVersion.zip"
        Compress-Archive "$run/package/*" -DestinationPath $zip -Force
        & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $zip -Schema $schemaPath -Unified
        Move-Item -LiteralPath $zip -Destination "$repo/releases" -Force
        Write-Output "$repo/releases/$(Split-Path -Leaf $zip)"
    }
} finally {
    Pop-Location
}
