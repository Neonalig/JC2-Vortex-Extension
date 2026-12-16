#Requires -Version 7.4
param(
    [ValidateSet('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control','Grapple Aim Assist','Vehicle Camera Modes','Panau Radio','Asset Composition','Panau Map Tools','Black Market Weapon Icons','Black Market Improvements','UI Tweaks')]
    [string[]]$Project = @('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control','Grapple Aim Assist','Vehicle Camera Modes','Panau Radio','Asset Composition','UI Tweaks'),
    [ValidateSet('Release', 'Debug')]
    [string]$Configuration,
    [string]$GamePath,
    [switch]$Preview,
    [string]$Schema
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if (-not $Configuration) {
    throw 'Choose one build configuration with -Configuration Debug or -Configuration Release.'
}

$schemaPath = if ($Schema) { (Resolve-Path -LiteralPath $Schema).Path }
function Publish-Fomod($repo, $run, $name, $packageVersion) {
    New-Item -ItemType Directory -Force "$repo/releases" | Out-Null
    if ($Preview -or $Configuration -eq 'Debug') { $packageVersion += '-preview' }
    $zip = "$run/$name-$packageVersion.zip"
    $package = "$run/package"
    node "$PSScriptRoot/tools/fomod.js" $repo "$run/stage" $package $name $packageVersion
    Compress-Archive "$package/*" -DestinationPath $zip
    & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $zip -Schema $schemaPath -Unified
    Move-Item -LiteralPath $zip -Destination "$repo/releases" -Force
    Write-Output "$repo/releases/$(Split-Path -Leaf $zip)"
}

$pda = @{
    'Panau Map Tools' = @('Build-MapTools.py', 'jc2.panau-map-tools', 'JC2-Panau-Map-Tools')
    'Black Market Weapon Icons' = @('Build-WeaponIcons.py', 'jc2.black-market-weapon-icons', 'JC2-Black-Market-Improvements')
}
if ($GamePath) {
    $GamePath = (Resolve-Path -LiteralPath $GamePath).Path
    if (!$PSBoundParameters.ContainsKey('Project')) { $Project += $pda.Keys }
}
Push-Location (Split-Path $PSScriptRoot)
try {
    foreach ($repo in $Project) {
        if ($repo -eq 'Black Market Improvements') { $repo = 'Black Market Weapon Icons' }
        $build = "$repo/build/vortex-$($Configuration.ToLowerInvariant())"
        if ($pda.ContainsKey($repo)) {
            if (!$GamePath) { throw "Supply -GamePath for $repo." }
            $builder, $id, $name = $pda[$repo]
            if ($repo -eq 'Black Market Weapon Icons') {
                $run = "$build/$([guid]::NewGuid())"
                python -B "$PSScriptRoot/tools/stage-pda.py" "$repo/$builder" $GamePath "$run/stage" $id
                Copy-Item -LiteralPath "$repo/INSTALL.md" -Destination "$run/stage/JC2BlackMarketImprovements-Install.md"
                Publish-Fomod $repo $run $name '0.2.0'
                continue
            }
        }
        $configure = @("-DCMAKE_CONFIGURATION_TYPES=$Configuration")
        if ($repo -in @('Vehicle Camera Modes', 'Asset Composition', 'Panau Map Tools', 'Grapple Aim Assist', 'Independent Tether', 'Wingsuit', 'Parachute Momentum Fix', 'Panau Radio')) {
            $configure += "-DJC2_PREVIEW=$($Preview -or $Configuration -eq 'Debug')"
        }
        if ($repo -eq 'Vehicle Camera Modes') {
            $configure += '-DCMAKE_MODULE_LINKER_FLAGS_DEBUG=/DEBUG /PDBALTPATH:JC2VehicleCameraModes.pdb'
        }
        if ($repo -ne 'Falling Control') { $configure += '-DBUILD_TESTING=ON' }
        if ($repo -eq 'Asset Composition') {
            if (!$env:VCPKG_ROOT) { throw 'Set VCPKG_ROOT to build Asset Composition.' }
            $zlib = "$env:VCPKG_ROOT/packages/zlib_x86-windows-static-md"
            $json = "$env:VCPKG_ROOT/packages/nlohmann-json_x86-windows-static-md/share/nlohmann_json"
            if ((Test-Path -LiteralPath "$zlib/lib/zs.lib") -and
                (Test-Path -LiteralPath "$zlib/debug/lib/zsd.lib") -and
                (Test-Path -LiteralPath "$json/nlohmann_jsonConfig.cmake")) {
                $configure += '-DCMAKE_TOOLCHAIN_FILE=', "-DZLIB_INCLUDE_DIR=$zlib/include",
                    "-DZLIB_LIBRARY_RELEASE=$zlib/lib/zs.lib", "-DZLIB_LIBRARY_DEBUG=$zlib/debug/lib/zsd.lib",
                    "-Dnlohmann_json_DIR=$json"
            } else {
                $configure += "-DCMAKE_TOOLCHAIN_FILE=$env:VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake",
                    '-DVCPKG_TARGET_TRIPLET=x86-windows-static-md'
            }
        }
        cmake -S $repo -B $build -A Win32 @configure
        cmake --build $build --config $Configuration -- /m:1 /nr:false
        ctest --test-dir $build -C $Configuration --output-on-failure
        $run = "$build/$([guid]::NewGuid())"
        cmake --install $build --config $Configuration --prefix "$run/stage"
        $version = (Select-String "^CMAKE_PROJECT_VERSION:STATIC=(.+)$" "$build/CMakeCache.txt").Matches[0].Groups[1].Value
        if ($pda.ContainsKey($repo)) {
            python -B "$PSScriptRoot/tools/stage-pda.py" "$repo/$builder" $GamePath "$run/stage" $id
            Publish-Fomod $repo $run $name $version
            continue
        }
        $name = (Get-Item "$run/stage/*.asi").BaseName
        if ($repo -eq 'Parachute Momentum Fix') { $name = 'JC2-Parachute-Improvements' }
        if ($repo -eq 'Wingsuit') { $name = 'JC2-Wingsuit' }
        if ($repo -eq 'UI Tweaks') { $name = 'JC2-UI-Tweaks' }
        if ($repo -eq 'Vehicle Camera Modes') { $name = 'JC2-Vehicle-Camera-Modes' }
        if ($repo -eq 'Panau Radio') { $name = 'JC2-Panau-Radio' }
        if ($repo -eq 'Asset Composition') { $name = 'JC2-Asset-Composition' }
        Publish-Fomod $repo $run $name $version
    }
} finally {
    Pop-Location
}
