#Requires -Version 7.4
param(
    [ValidateSet('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control')]
    [string[]]$Project = @('Independent Tether','Parachute Momentum Fix','Wingsuit','Mesh Crash Fix','Falling Control'),
    [string]$Schema
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$schemaPath = if ($Schema) { (Resolve-Path -LiteralPath $Schema).Path }
Push-Location (Split-Path $PSScriptRoot)
try {
    foreach ($repo in $Project) {
        $build = "$repo/build/vortex"
        cmake -S $repo -B $build -A Win32 -DBUILD_TESTING=ON
        cmake --build $build --config Release -- /m:1 /nr:false
        ctest --test-dir $build -C Release --output-on-failure
        $run = "$build/$([guid]::NewGuid())"
        cmake --install $build --config Release --prefix "$run/stage"
        $version = (Select-String "^CMAKE_PROJECT_VERSION:STATIC=(.+)$" "$build/CMakeCache.txt").Matches[0].Groups[1].Value
        $name = (Get-Item "$run/stage/*.asi").BaseName
        if ($repo -eq 'Parachute Momentum Fix') { $name = 'JC2-Parachute-Improvements' }
        if ($repo -eq 'Wingsuit') { $name = 'JC2-Wingsuit' }
        New-Item -ItemType Directory -Force "$repo/releases" | Out-Null
        node "$PSScriptRoot/tools/fomod.js" $repo "$run/stage" "$run/package" $name $version
        $splitFlight = $repo -in 'Parachute Momentum Fix','Wingsuit'
        if ($splitFlight -or $repo -eq 'Independent Tether') {
            Compress-Archive "$run/stage/*" -DestinationPath "$repo/releases/$name-$version-manual-preview.zip" -Force
        } elseif ($name -eq 'JC2BugFixes') {
            Compress-Archive "$run/stage/*" -DestinationPath "$repo/releases/$name-$version-standalone-preview.zip" -Force
        }
        $suffix = if ($splitFlight) { 'FOMOD-preview' } else { 'FOMOD-preview3' }
        $zip = "$repo/releases/$name-$version-$suffix.zip"
        Compress-Archive "$run/package/*" -DestinationPath $zip -Force
        & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $zip -Schema $schemaPath
    }
} finally {
    Pop-Location
}
