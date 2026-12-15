#Requires -Version 7.4
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

Push-Location (Split-Path $PSScriptRoot)
try {
    foreach ($project in 'Independent Tether','Parachute Momentum Fix','Mesh Crash Fix','Falling Control') {
        $build = "$project/build/vortex"
        cmake -S $project -B $build -A Win32 -DBUILD_TESTING=ON
        cmake --build $build --config Release -- /m:1 /nr:false
        ctest --test-dir $build -C Release --output-on-failure
        $run = "$build/$([guid]::NewGuid())"
        cmake --install $build --config Release --prefix "$run/stage"
        node "$PSScriptRoot/tools/fomod.js" $project "$run/stage" "$run/package"
        $version = (Select-String "^CMAKE_PROJECT_VERSION:STATIC=(.+)$" "$build/CMakeCache.txt").Matches[0].Groups[1].Value
        $name = (Get-Item "$run/stage/*.asi").BaseName
        if ($name -eq 'JC2ParachuteMomentumFix') { $name = 'JC2-Wingsuit' }
        New-Item -ItemType Directory -Force "$project/releases" | Out-Null
        $zip = "$project/releases/$name-$version-FOMOD-preview.zip"
        Compress-Archive "$run/package/*" -DestinationPath $zip -Force
        & "$PSScriptRoot/tools/test-fomod.ps1" -Archive $zip
    }
} finally {
    Pop-Location
}
