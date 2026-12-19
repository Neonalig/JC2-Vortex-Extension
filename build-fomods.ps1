#Requires -Version 7.4
param(
    [ValidatePattern('^[A-Za-z][A-Za-z0-9]*( [A-Za-z0-9]+)*$')]
    [string[]]$Project = @('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control','Grapple Aim Assist','Vehicle Camera Modes','Vehicle Impacts','Vehicle Improvements','Vehicle Hijacking','Hoverboard','Spawn Helper','Panau Radio','Asset Composition','UI Tweaks','Cut Content Black Market','Cut Content Combat','Cut Content Movement','Cut Content Transport','Cut Content World','Combat Tweaks'),
    [ValidateSet('Release')]
    [string]$Configuration = 'Release',
    [string]$GamePath,
    [string]$Schema
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if (-not $Configuration) {
    throw 'Choose the Release configuration.'
}

$schemaPath = if ($Schema) { (Resolve-Path -LiteralPath $Schema).Path }
function Publish-Fomod($repo, $run, $name, $packageVersion) {
    New-Item -ItemType Directory -Force "$repo/releases" | Out-Null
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
    if (!$PSBoundParameters.ContainsKey('Project')) { $Project += $pda.Keys + @('Cut Content Dialogue','Cut Content Vehicles') }
}
Push-Location (Split-Path $PSScriptRoot)
try {
    foreach ($repo in $Project) {
        if ($repo -in @('Cut Content Dialogue','Cut Content Vehicles')) {
            if (!$GamePath) { throw "Supply -GamePath for $repo." }
            $builder = if ($repo -eq 'Cut Content Dialogue') { 'Build-Dialogue.py' } else { 'Build-Vehicles.py' }
            $archive = python -B "$repo/$builder" --game $GamePath | Select-Object -Last 1
            & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $archive -Schema $schemaPath -Unified
            Write-Output $archive
            continue
        }
        if ($repo -eq 'Black Market Improvements') { $repo = 'Black Market Weapon Icons' }
        if ($repo -in @('Asset Composition','Panau Map Tools') -and $Configuration -ne 'Release') {
            throw "$repo uses one Release build with in-game diagnostic settings."
        }
        $custom = Test-Path -LiteralPath "$repo/fomod.json"
        if (!$custom -and $repo -notin @('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control','Grapple Aim Assist','Vehicle Camera Modes','Panau Radio','Asset Composition','Panau Map Tools','Black Market Weapon Icons','UI Tweaks','Cut Content World')) {
            throw "Unknown project $repo. New projects need fomod.json."
        }
        $build = "$repo/build/vortex-$($Configuration.ToLowerInvariant())"
        if ($pda.ContainsKey($repo)) {
            if (!$GamePath) { throw "Supply -GamePath for $repo." }
            $builder, $id, $name = $pda[$repo]
        }
        $configure = @("-DCMAKE_CONFIGURATION_TYPES=$Configuration")
        if ($repo -eq 'Black Market Weapon Icons') {
            $configure += "-DJC2_GAME_PATH:PATH=$GamePath"
        }
        if ($repo -eq 'Vehicle Camera Modes') {
            $configure += '-DCMAKE_MODULE_LINKER_FLAGS_DEBUG=/DEBUG /PDBALTPATH:JC2VehicleCameraModes.pdb'
        }
        $configure += '-DBUILD_TESTING=ON'
        if ($repo -in @('Asset Composition','Cut Content World')) {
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
        if ($custom) { $name = 'JC2-' + $repo.Replace(' ', '-') }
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
