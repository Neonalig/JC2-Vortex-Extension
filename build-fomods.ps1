#Requires -Version 7.4
param(
    [ValidatePattern('^[A-Za-z][A-Za-z0-9]*( [A-Za-z0-9]+)*$')]
    [string[]]$Project,
    [ValidateSet('Release')]
    [string]$Configuration = 'Release',
    [string]$GamePath,
    [string]$Schema
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$schemaPath = if ($Schema) { (Resolve-Path -LiteralPath $Schema).Path }
if ($GamePath) { $GamePath = (Resolve-Path -LiteralPath $GamePath).Path }

function Read-Manifest($repo) {
    $file = "$repo/fomod.json"
    if (!(Test-Path -LiteralPath $file)) { throw "$repo has no fomod.json." }
    $manifest = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json -AsHashtable
    if (!$manifest.build) { throw "$repo/fomod.json has no build section." }
    $manifest
}

function Publish-Fomod($repo, $run, $name, $packageVersion) {
    New-Item -ItemType Directory -Force "$repo/releases" | Out-Null
    $zip = "$run/$name-$packageVersion.zip"
    $package = "$run/package"
    node "$PSScriptRoot/tools/fomod.js" $repo "$run/stage" $package $packageVersion
    Compress-Archive "$package/*" -DestinationPath $zip
    & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $zip -Schema $schemaPath -Unified
    Move-Item -LiteralPath $zip -Destination "$repo/releases" -Force
    Write-Output "$repo/releases/$(Split-Path -Leaf $zip)"
}

function Get-VcpkgFlags {
    if (!$env:VCPKG_ROOT) { throw 'Set VCPKG_ROOT.' }
    $zlib = "$env:VCPKG_ROOT/packages/zlib_x86-windows-static-md"
    $json = "$env:VCPKG_ROOT/packages/nlohmann-json_x86-windows-static-md/share/nlohmann_json"
    if ((Test-Path -LiteralPath "$zlib/lib/zs.lib") -and
        (Test-Path -LiteralPath "$zlib/debug/lib/zsd.lib") -and
        (Test-Path -LiteralPath "$json/nlohmann_jsonConfig.cmake")) {
        '-DCMAKE_TOOLCHAIN_FILE=', "-DZLIB_INCLUDE_DIR=$zlib/include",
            "-DZLIB_LIBRARY_RELEASE=$zlib/lib/zs.lib", "-DZLIB_LIBRARY_DEBUG=$zlib/debug/lib/zsd.lib",
            "-Dnlohmann_json_DIR=$json"
    } else {
        "-DCMAKE_TOOLCHAIN_FILE=$env:VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake",
            '-DVCPKG_TARGET_TRIPLET=x86-windows-static-md'
    }
}

Push-Location (Split-Path $PSScriptRoot)
try {
    if ($Project) {
        $builds = foreach ($repo in $Project) { @{ Repo = $repo; Manifest = Read-Manifest $repo } }
    } else {
        $builds = foreach ($dir in Get-ChildItem -Directory) {
            $file = Join-Path $dir.FullName 'fomod.json'
            if (!(Test-Path -LiteralPath $file)) { continue }
            $manifest = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json -AsHashtable
            if (!$manifest.build) { continue }
            if ('game' -in $manifest.build.needs -and !$GamePath) {
                Write-Warning "Skipping $($dir.Name). Supply -GamePath to build it."
                continue
            }
            @{ Repo = $dir.Name; Manifest = $manifest }
        }
    }
    foreach ($entry in $builds) {
        $repo = $entry.Repo
        $build = $entry.Manifest.build
        $needs = @($build.needs)
        if ('game' -in $needs -and !$GamePath) { throw "Supply -GamePath for $repo." }
        if ($build.kind -eq 'python') {
            $archive = python -B "$repo/$($build.script)" --game $GamePath | Select-Object -Last 1
            & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $archive -Schema $schemaPath -Unified
            Write-Output $archive
            continue
        }
        if ($build.kind -notin 'cmake', 'pda') { throw "$repo/fomod.json has unknown build kind '$($build.kind)'." }
        $binary = "$repo/build/vortex-$($Configuration.ToLowerInvariant())"
        $configure = @("-DCMAKE_CONFIGURATION_TYPES=$Configuration")
        $configure += @($build.configure | Where-Object { $_ } | ForEach-Object { $_.Replace('{game}', $GamePath) })
        $configure += '-DBUILD_TESTING=ON'
        if ('vcpkg' -in $needs) { $configure += Get-VcpkgFlags }
        cmake -S $repo -B $binary -A Win32 @configure
        cmake --build $binary --config $Configuration -- /m:1 /nr:false
        ctest --test-dir $binary -C $Configuration --output-on-failure
        $run = "$binary/$([guid]::NewGuid())"
        cmake --install $binary --config $Configuration --prefix "$run/stage"
        $version = (Select-String "^CMAKE_PROJECT_VERSION:STATIC=(.+)$" "$binary/CMakeCache.txt").Matches[0].Groups[1].Value
        if ($build.kind -eq 'pda') {
            python -B "$PSScriptRoot/tools/stage-pda.py" $repo $GamePath "$run/stage"
        }
        $name = $entry.Manifest.package ?? ($entry.Manifest.name ?? $repo).Replace(' ', '-')
        Publish-Fomod $repo $run $name $version
    }
} finally {
    Pop-Location
}
