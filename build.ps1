$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $version = (Get-Content info.json -Raw | ConvertFrom-Json).version
    $stage = New-Item -ItemType Directory -Force "build/$([guid]::NewGuid())"
    New-Item -ItemType Directory -Force releases | Out-Null
    Copy-Item index.js,installer.js,patch.js,scan.js,info.json,packages.json,gameart.jpg -Destination $stage
    # Vortex prefers the Nexus tile and thumbnail over the local game logo.
    $styles = foreach ($asset in @('tile','gameart'), @('thumbnail','icon')) {
        $data = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PSScriptRoot/$($asset[1]).jpg"))
        'img[src="https://images.nexusmods.com/images/games/v2/294/' + $asset[0] + '.jpg"] { content: url("data:image/jpeg;base64,' + $data + '"); }'
    }
    Set-Content -Path "$stage/jc2.scss" -Value $styles -Encoding ascii
    $target = Join-Path $PSScriptRoot "releases/Just-Cause-2-Support-$version.zip"
    Compress-Archive -Path "$stage/*" -DestinationPath $target -Force
    Write-Output $target
} finally {
    Pop-Location
}
