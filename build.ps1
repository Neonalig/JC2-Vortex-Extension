param([string]$FrameworkZip = "$PSScriptRoot\..\Asset Composition\releases\JC2-Asset-Composition-0.3.0.zip")
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $packages = Get-Content packages.json -Raw | ConvertFrom-Json
    $version = (Get-Content info.json -Raw | ConvertFrom-Json).version
    $stage = New-Item -ItemType Directory -Force "build/$([guid]::NewGuid())"
    New-Item -ItemType Directory -Force releases | Out-Null
    if (!(Test-Path vendor/upstream.zip)) {
        Invoke-WebRequest 'https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/download/v9.7.4/Ultimate-ASI-Loader.zip' -OutFile vendor/upstream.zip
    }
    function Copy-VerifiedPackage($source, $pkg) {
        if ((Get-FileHash $source).Hash -ne $pkg.sha256) { throw "Unexpected SHA256 for $source" }
        Copy-Item $source (Join-Path $stage $pkg.name)
    }
    Copy-VerifiedPackage vendor/upstream.zip $packages.loader
    Copy-VerifiedPackage $FrameworkZip $packages.framework
    Copy-Item index.js,installer.js,patch.js,scan.js,info.json,packages.json,gameart.jpg,vendor/LICENSE.txt -Destination $stage
    $target = Join-Path $PSScriptRoot "releases/Just-Cause-2-Support-$version.zip"
    Compress-Archive -Path "$stage/*" -DestinationPath $target -Force
    Write-Output $target
} finally {
    Pop-Location
}
