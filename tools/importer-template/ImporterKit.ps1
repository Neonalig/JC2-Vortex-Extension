# Shared helpers for JC2 importers: parent mod metadata, game detection, tool downloads, source checks, pack ZIPs and
# the Vortex hand-off. Each importer ships an unchanged copy of the canonical file in
# Vortex Extension/tools/importer-template. tools/test-importer-kit.ps1 reports copies that differ.

# Returns the parent mod metadata, <Parent>.json beside the importer: name, package, version, author and category.
function Read-ImporterInfo([string]$File) {
    $path = Join-Path $PSScriptRoot $File
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "$File is missing. Run the importer from the extracted importer ZIP."
    }
    $info = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    if ($info.version -cnotmatch '^\d+\.\d+\.\d+$') { throw "Invalid $($info.name) version." }
    return $info
}

function Read-RegistryValue([string]$Key, [string]$Name) {
    try {
        Get-ItemPropertyValue -LiteralPath $Key -Name $Name -ErrorAction Stop
    } catch {
        Write-Verbose "Could not read $Name from $Key."
    }
}

# Returns the install folder of a Steam app in every Steam library that has it.
function Find-SteamInstallations([int]$AppId) {
    $libraries = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($steam in @(
        (Read-RegistryValue 'HKCU:/SOFTWARE/Valve/Steam' 'SteamPath'),
        (Read-RegistryValue 'HKLM:/SOFTWARE/WOW6432Node/Valve/Steam' 'InstallPath'),
        (Read-RegistryValue 'HKLM:/SOFTWARE/Valve/Steam' 'InstallPath'),
        (Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Steam')
    )) {
        if (-not $steam -or -not (Test-Path -LiteralPath $steam -PathType Container)) { continue }
        [void]$libraries.Add($steam)
        $list = Join-Path $steam 'steamapps/libraryfolders.vdf'
        if (-not (Test-Path -LiteralPath $list -PathType Leaf)) { continue }
        $vdf = Get-Content -LiteralPath $list -Raw
        foreach ($match in [regex]::Matches($vdf, '"path"\s+"([^"]+)"')) {
            [void]$libraries.Add($match.Groups[1].Value.Replace('\\', '\'))
        }
    }
    foreach ($library in $libraries) {
        $manifest = Join-Path $library "steamapps/appmanifest_${AppId}.acf"
        if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) { continue }
        $acf = Get-Content -LiteralPath $manifest -Raw
        if ($acf -match '"installdir"\s+"([^"]+)"') {
            Join-Path $library "steamapps/common/$($Matches[1])"
        }
    }
}

# Returns the distinct resolved folders among $Candidates that pass $Test.
function Select-GameInstallations([string[]]$Candidates, [scriptblock]$Test) {
    $valid = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($path in $Candidates) {
        if ($path -and (Test-Path -LiteralPath $path -PathType Container) -and (& $Test $path)) {
            $resolved = (Resolve-Path -LiteralPath $path).Path
            if ($valid.Add($resolved)) { $resolved }
        }
    }
}

# Returns the game folder to read. Without -Path, asks with the first detected folder as the default, or takes the only
# detected folder when unattended. $Missing is the error for a folder that fails $Test, with {0} for the folder.
function Resolve-GameInstallation(
    [string]$Game, [string]$Path, [string[]]$Detected, [scriptblock]$Test, [string]$Parameter, [string]$Missing,
    [bool]$Unattended
) {
    if (-not $Path) {
        $Detected = @($Detected)
        if ($Unattended) {
            if ($Detected.Count -ne 1) { throw "Supply -$Parameter to choose a supported $Game installation." }
            $Path = $Detected[0]
        } else {
            if ($Detected.Count -gt 1) {
                Write-Host "$Game installations"
                for ($i = 0; $i -lt $Detected.Count; ++$i) { Write-Host "  $($i + 1). $($Detected[$i])" }
            }
            $default = if ($Detected.Count) { " [$($Detected[0])]" } else { '' }
            $Path = Read-Host "$Game folder$default"
            $selection = 0
            if (-not $Path -and $Detected.Count) { $Path = $Detected[0] }
            elseif ([int]::TryParse($Path, [ref]$selection) -and $selection -ge 1 -and $selection -le $Detected.Count) {
                $Path = $Detected[$selection - 1]
            }
        }
    }
    if (-not $Path) { throw "A $Game folder is required." }
    $Path = $Path.Trim().Trim('"')
    if (-not (Test-Path -LiteralPath $Path -PathType Container) -or -not (& $Test $Path)) { throw ($Missing -f $Path) }
    return (Resolve-Path -LiteralPath $Path).Path
}

# Returns the folder holding every release's Executable, downloading and checking missing releases into $Cache.
# A release is @{ Name; Label; Url; Sha256; Into; Executable }: Into is the folder the ZIP unpacks to and Executable a
# file inside the result, both relative to the tools folder. $Path, when given, must already hold every release.
function Resolve-ImportTools(
    [hashtable[]]$Releases, [string]$Path, [string]$Cache, [string]$Description, [string]$Scratch, [bool]$Download,
    [bool]$Unattended
) {
    if ($Path) {
        $Path = (Resolve-Path -LiteralPath $Path).Path
        foreach ($release in $Releases) {
            if (-not (Test-Path -LiteralPath (Join-Path $Path $release.Executable) -PathType Leaf)) {
                throw "Could not find $($release.Executable) in $Path."
            }
        }
        return $Path
    }
    $missing = @($Releases | Where-Object { -not (Test-Path -LiteralPath (Join-Path $Cache $_.Executable) -PathType Leaf) })
    if ($missing.Count -and -not $Download) {
        if ($Unattended) { throw 'Use -DownloadTools or supply -ToolsDirectory.' }
        $answer = Read-Host "Download $Description from GitHub? [y/N]"
        if ($answer -notin 'y', 'yes') { throw 'Supply the extracted tools with -ToolsDirectory.' }
    }
    foreach ($release in $missing) {
        $label = $release.Label ?? $release.Name
        Write-Host "Downloading $label..."
        $zip = Join-Path $Scratch "$($release.Name).zip"
        $null = Invoke-WebRequest -Uri $release.Url -OutFile $zip -TimeoutSec 120
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $release.Sha256) {
            throw "The $label download did not match its expected SHA-256."
        }
        Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $Cache ($release.Into ?? '')) -Force
        if (-not (Test-Path -LiteralPath (Join-Path $Cache $release.Executable) -PathType Leaf)) {
            throw "Could not unpack $label."
        }
    }
    return $Cache
}

# Throws $Message unless the bytes, or the file at a path, have the SHA-256 $Expected.
function Assert-Sha256($Data, [string]$Expected, [string]$Message) {
    $hash = if ($Data -is [byte[]]) {
        [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Data))
    } elseif ($Data -and (Test-Path -LiteralPath $Data -PathType Leaf)) {
        (Get-FileHash -LiteralPath $Data -Algorithm SHA256).Hash
    }
    if ($hash -ne $Expected) { throw $Message }
}

# Creates an empty folder under the temp folder for one run and returns its path.
function New-ImportScratch([string]$Prefix) {
    return (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("$Prefix-" + [Guid]::NewGuid()))).FullName
}

# Deletes a folder New-ImportScratch made, and nothing else.
function Remove-ImportScratch([string]$Scratch, [string]$Prefix) {
    if (-not $Scratch -or -not (Test-Path -LiteralPath $Scratch -PathType Container)) { return }
    $temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\', '/')
    $resolved = [IO.Path]::GetFullPath($Scratch)
    if ((Split-Path $resolved -Parent).TrimEnd('\', '/') -ieq $temp -and
        (Split-Path $resolved -Leaf) -match ('^' + [regex]::Escape($Prefix) + '-[0-9a-f-]{36}$')) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

# Returns the full output path. Throws for a path that is not a ZIP or, without -AllowExisting, already exists.
function Resolve-ImportOutput([string]$Path, [switch]$AllowExisting) {
    $fullPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    if ([IO.Path]::GetExtension($fullPath) -ine '.zip') { throw 'The output path must end in .zip.' }
    if (-not $AllowExisting -and (Test-Path -LiteralPath $fullPath)) { throw "Output already exists: $fullPath. Choose a new path." }
    return $fullPath
}

# Writes pack.json, the Asset Composition pack descriptor, into a pack folder. The ID is the folder name. $Group names
# the toggle the pack belongs to; empty fields are left out.
function Write-PackInfo(
    [string]$Folder, [string]$Name, [string]$Version, [string]$Author, [string]$Source, [string]$Licence, [string]$Group
) {
    $info = [ordered]@{ id = (Split-Path $Folder -Leaf) }
    foreach ($field in @(('name', $Name), ('version', $Version), ('author', $Author), ('source', $Source),
            ('licence', $Licence), ('group', $Group))) {
        if ($field[1]) { $info[$field[0]] = $field[1] }
    }
    $info | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Folder 'pack.json') -Encoding utf8
}

# Writes fomod/info.xml, fomod/ModuleConfig.xml and fomod/cover.png into the package folder. $Folders are the
# package's game-relative folders, installed as they are. The XML uses CRLF whatever the script's line endings.
function Write-PackFomod(
    [string]$Package, [string]$Name, [string]$Author, [string]$Version, [string]$Description, [string]$Category,
    [string]$Requires, [string]$RequiresVersion, [string[]]$Folders, [string]$Cover
) {
    $name = [Security.SecurityElement]::Escape($Name)
    $description = [Security.SecurityElement]::Escape($Description)
    $author = [Security.SecurityElement]::Escape($Author)
    $category = [Security.SecurityElement]::Escape($Category)
    $required = [Security.SecurityElement]::Escape($Requires)
    $dir = Join-Path $Package 'fomod'
    $null = New-Item -ItemType Directory -Path $dir
    Copy-Item -LiteralPath $Cover -Destination (Join-Path $dir 'cover.png')
    @"
<?xml version="1.0" encoding="utf-8"?>
<fomod>
  <Name>$name</Name>
  <Author>$author</Author>
  <Requires name="$required" versionMatch="&gt;=$RequiresVersion-0"/>
  <Version>$Version</Version>
  <Description>$description</Description>
  <Groups><element>$category</element></Groups>
</fomod>
"@ -replace '\r?\n', "`r`n" | Set-Content -LiteralPath (Join-Path $dir 'info.xml') -Encoding utf8
    $lines = foreach ($folder in $Folders) {
        $folder = [Security.SecurityElement]::Escape($folder.Replace('/', '\'))
        "    <folder source=`"$folder`" destination=`"$folder`" />"
    }
    @"
<?xml version="1.0" encoding="utf-8"?>
<config xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://qconsulting.ca/fo3/ModConfig5.0.xsd">
  <moduleName>$name</moduleName>
  <moduleImage path="fomod\cover.png" showImage="true" showFade="false"/>
  <requiredInstallFiles>
$($lines -join "`r`n")
  </requiredInstallFiles>
</config>
"@ -replace '\r?\n', "`r`n" | Set-Content -LiteralPath (Join-Path $dir 'ModuleConfig.xml') -Encoding utf8
}

# Zips the package folder to $Output through a temporary file, so an interrupted run leaves no partial ZIP.
function Write-LocalImportPackage(
    [string]$Package, [string]$Output, [IO.Compression.CompressionLevel]$Level = [IO.Compression.CompressionLevel]::Optimal
) {
    $parent = Split-Path $Output -Parent
    $null = New-Item -ItemType Directory -Path $parent -Force
    $partial = Join-Path $parent ('.importer-' + [Guid]::NewGuid() + '.zip')
    try {
        [IO.Compression.ZipFile]::CreateFromDirectory($Package, $partial, $Level, $false)
        [IO.File]::Move($partial, $Output)
    } finally {
        if (Test-Path -LiteralPath $partial -PathType Leaf) { Remove-Item -LiteralPath $partial }
    }
}

function Find-Vortex([string]$RequestedPath) {
    $known = @(
        $RequestedPath,
        (Get-Process -Name Vortex -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path),
        (Get-Command Vortex.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source),
        (Join-Path $env:ProgramFiles 'Black Tree Gaming Ltd/Vortex/Vortex.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs/Vortex/Vortex.exe')
    )
    foreach ($candidate in $known) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
}

# Offers to send the ZIP to Vortex, or says how to install it. $Requirement names what to install first.
# $Followup is printed after Vortex opens, for a second ZIP to install by hand.
function Install-ImportPackage(
    [string]$Output, [string]$Requirement, [string]$VortexPath, [bool]$InstallInVortex, [bool]$Unattended,
    [string]$Followup
) {
    Write-Host "Install the generated ZIP after installing $Requirement."
    $vortex = Find-Vortex $VortexPath
    if ($InstallInVortex -and -not $vortex) { throw 'Vortex was not found. The ZIP is ready to install manually.' }
    if ($vortex -and -not $InstallInVortex -and -not $Unattended) {
        Write-Host 'Select Just Cause 2 in Vortex before installing the ZIP.'
        $answer = Read-Host 'Send the ZIP to Vortex? [y/N]'
        $InstallInVortex = $answer -in 'y', 'yes'
    }
    if ($InstallInVortex) {
        Start-Process -FilePath $vortex -ArgumentList @('--install-archive', ('"{0}"' -f $Output)) -WindowStyle Hidden
        Write-Host 'Vortex is opening the ZIP. Follow the installer in Vortex.'
        if ($Followup) { Write-Host $Followup }
    } else {
        Write-Host 'In Vortex, select Just Cause 2 and use Install From File.'
    }
}
