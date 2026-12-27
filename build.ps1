$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $version = (Get-Content info.json -Raw | ConvertFrom-Json).version
    $stage = New-Item -ItemType Directory -Force "build/$([guid]::NewGuid())"
    $artwork = New-Item -ItemType Directory "$stage/artwork"
    Copy-Item artwork/4gb-patch-cover.png,artwork/dxvk-cover.png,artwork/ultimate-asi-loader-cover.png -Destination $artwork
    New-Item -ItemType Directory -Force releases | Out-Null
    Copy-Item index.js,installer.js,patch.js,pe.js,scan.js,setup.js,dxvk.js,fomod-info.js,fomod-package.js,fomod-dependencies.js,launch-diagnostics.js,mod-settings.js,categories.js,info.json,packages.json,gameart.png,LICENSE -Destination $stage
    foreach ($module in 'yauzl','pend','sax') {
        $targetDir = New-Item -ItemType Directory -Force "$stage/node_modules/$module"
        Get-ChildItem "node_modules/$module" -Exclude README.md,test.js | Copy-Item -Destination $targetDir -Recurse
    }
    $cover = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PSScriptRoot/artwork/portrait.png"))
    $icon = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PSScriptRoot/icon.png"))
    # The sidebar switches between the local logo, the CDN and a cached file URL.
    $styles = @"
img[src="https://images.nexusmods.com/images/games/v2/294/tile.jpg"] {
    content: url("data:image/png;base64,$cover");
}
button[aria-label="Just Cause 2"] > img.object-cover,
img[src$="/icon_cache/justcause2.jpg"],
img[src="https://images.nexusmods.com/images/games/v2/294/thumbnail.jpg"] {
    content: url("data:image/png;base64,$icon");
}
"@
    Set-Content -Path "$stage/jc2.scss" -Value $styles -Encoding ascii
    $target = Join-Path $PSScriptRoot "releases/Just-Cause-2-Support-$version.zip"
    Compress-Archive -Path "$stage/*" -DestinationPath $target -Force
    Write-Output $target
} finally {
    Pop-Location
}
