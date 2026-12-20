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

# Runs $Script once per item, at most $Limit at a time, and emits one result per item in item order:
# @{ Item; Output; Error }, where Error is the terminating error or $null. Each runspace dot-sources $Scripts, then
# gets the variables of the calling function and its script. Host, warning and verbose output is replayed in item
# order once the item finishes. Items share the variables' objects: keep per-item state and scratch files apart.
function Invoke-ImportParallel(
    [object[]]$Items, [scriptblock]$Script, [string[]]$Scripts, [string]$Activity, [int]$Limit = [Environment]::ProcessorCount
) {
    $automatic = 'args', 'input', 'MyInvocation', 'PSBoundParameters', 'PSCmdlet', 'PSCommandPath', 'PSScriptRoot',
        'Error', 'LASTEXITCODE', 'Matches', 'PWD', 'foreach', 'switch', 'this', '_', 'PSItem', 'StackTrace'
    $variables = @{}
    foreach ($scope in 'Script', 1) {
        foreach ($variable in Get-Variable -Scope $scope) {
            if ($variable.Name -in $automatic -or
                $variable.Options -band ([Management.Automation.ScopedItemOptions]'ReadOnly, Constant, AllScope')) { continue }
            $variables[$variable.Name] = $variable.Value
        }
    }
    $worker = {
        param($__item, $__variables, $__scripts, $__body)
        Set-StrictMode -Version Latest
        $ErrorActionPreference = 'Stop'
        foreach ($__script in $__scripts) { . $__script }
        foreach ($__name in $__variables.Keys) {
            $__value = $__variables[$__name]
            # A script block runs in the runspace that made it, so rebuild it here.
            if ($__value -is [scriptblock]) { $__value = [scriptblock]::Create($__value.ToString()) }
            Set-Variable -Name $__name -Value $__value
        }
        $ProgressPreference = 'SilentlyContinue'
        $__output = [Collections.Generic.List[object]]::new()
        $__failure = $null
        try {
            & ([scriptblock]::Create($__body)) $__item *>&1 | ForEach-Object { $__output.Add($_) }
        } catch { $__failure = $_ }
        [pscustomobject]@{ Output = $__output; Error = $__failure }
    }.ToString()
    $pool = [RunspaceFactory]::CreateRunspacePool(1, [Math]::Max(1, $Limit))
    $pool.Open()
    $jobs = @()
    try {
        foreach ($item in $Items) {
            $shell = [PowerShell]::Create()
            $shell.RunspacePool = $pool
            $null = $shell.AddScript($worker).AddArgument($item).AddArgument($variables).AddArgument($Scripts).AddArgument($Script.ToString())
            $jobs += [pscustomobject]@{ Item = $item; Shell = $shell; Handle = $shell.BeginInvoke() }
        }
        foreach ($job in $jobs) {
            while (-not $job.Handle.AsyncWaitHandle.WaitOne(500)) {
                $done = @($jobs | Where-Object { $_.Handle.IsCompleted }).Count
                Write-Progress -Activity $Activity -Status "$done of $($jobs.Count) finished" -PercentComplete (100 * $done / $jobs.Count)
            }
            $result = $job.Shell.EndInvoke($job.Handle)[0]
            $job.Shell.Dispose()
            $output = foreach ($record in $result.Output) {
                switch ($record) {
                    { $_ -is [Management.Automation.InformationRecord] } { Write-Host $_.MessageData; break }
                    { $_ -is [Management.Automation.WarningRecord] } { Write-Warning $_.Message; break }
                    { $_ -is [Management.Automation.VerboseRecord] } { Write-Verbose $_.Message; break }
                    { $_ -is [Management.Automation.DebugRecord] } { Write-Debug $_.Message; break }
                    default { $_ }
                }
            }
            [pscustomobject]@{ Item = $job.Item; Output = $output; Error = $result.Error }
        }
    } finally {
        Write-Progress -Activity $Activity -Completed
        foreach ($job in $jobs) { if (-not $job.Handle.IsCompleted) { $job.Shell.Stop() }; $job.Shell.Dispose() }
        $pool.Dispose()
    }
}

# Writes pack.json, the Asset Composition pack descriptor, into a pack folder. The ID is the folder name. $Group names
# the toggle the pack belongs to. $Image is a DDS file in the pack folder, from Write-PackImage. Empty fields are left out.
function Write-PackInfo(
    [string]$Folder, [string]$Name, [string]$Version, [string]$Author, [string]$Source, [string]$Licence, [string]$Group,
    [string]$Description, [string]$Image
) {
    $info = [ordered]@{ id = (Split-Path $Folder -Leaf) }
    foreach ($field in @(('name', $Name), ('version', $Version), ('author', $Author), ('source', $Source),
            ('licence', $Licence), ('description', $Description), ('image', $Image), ('group', $Group))) {
        if ($field[1]) { $info[$field[0]] = $field[1] }
    }
    $info | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Folder 'pack.json') -Encoding utf8
}

# Writes the pack's Mods menu preview to <Folder>/preview.dds and returns the file name for Write-PackInfo. $Layers
# are image paths or System.Drawing bitmaps, drawn in order, centred and scaled to fit a $Size square.
# <remarks>Uncompressed 32-bit BGRA DDS with a full mip chain. $Size is a power of two.</remarks>
function Write-PackImage([string]$Folder, [object[]]$Layers, [int]$Size = 256) {
    Add-Type -AssemblyName System.Drawing.Common
    $canvas = [Drawing.Bitmap]::new($Size, $Size, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $stream = $null
    try {
        $graphics = [Drawing.Graphics]::FromImage($canvas)
        try {
            $graphics.InterpolationMode = 'HighQualityBicubic'
            $graphics.PixelOffsetMode = 'HighQuality'
            foreach ($layer in $Layers) {
                $owned = $layer -isnot [Drawing.Image]
                $image = if ($owned) { [Drawing.Image]::FromFile($layer) } else { $layer }
                try {
                    $scale = [Math]::Min($Size / $image.Width, $Size / $image.Height)
                    $width = [int]($image.Width * $scale)
                    $height = [int]($image.Height * $scale)
                    $graphics.DrawImage($image, [int](($Size - $width) / 2), [int](($Size - $height) / 2), $width, $height)
                } finally { if ($owned) { $image.Dispose() } }
            }
        } finally { $graphics.Dispose() }

        $mips = [int][Math]::Log2($Size) + 1
        $stream = [IO.File]::Create((Join-Path $Folder 'preview.dds'))
        $writer = [IO.BinaryWriter]::new($stream)
        $writer.Write([Text.Encoding]::ASCII.GetBytes('DDS '))
        # Header: caps, height, width, pitch, pixel format and mip count; 32-bit BGRA with alpha; texture, mipmaps.
        $header = [Collections.Generic.List[uint32]]::new([uint32[]](124, 0x2100F, $Size, $Size, ($Size * 4), 0, $mips))
        $header.AddRange([uint32[]]::new(11))
        $header.AddRange([uint32[]](32, 0x41, 0, 32, 0x00FF0000, 0x0000FF00, 0x000000FF, 0xFF000000u, 0x401008, 0, 0, 0, 0))
        foreach ($value in $header) { $writer.Write($value) }
        $level = $canvas
        for ($mip = 0; $mip -lt $mips; ++$mip) {
            if ($mip) {
                $side = $Size -shr $mip
                $next = [Drawing.Bitmap]::new($side, $side, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
                $graphics = [Drawing.Graphics]::FromImage($next)
                try {
                    $graphics.InterpolationMode = 'HighQualityBilinear'
                    $graphics.PixelOffsetMode = 'HighQuality'
                    $graphics.DrawImage($canvas, 0, 0, $side, $side)
                } finally { $graphics.Dispose() }
                if (-not [object]::ReferenceEquals($level, $canvas)) { $level.Dispose() }
                $level = $next
            }
            $rect = [Drawing.Rectangle]::new(0, 0, $level.Width, $level.Height)
            $bits = $level.LockBits($rect, 'ReadOnly', [Drawing.Imaging.PixelFormat]::Format32bppArgb)
            try {
                $row = [byte[]]::new($level.Width * 4)
                for ($y = 0; $y -lt $level.Height; ++$y) {
                    [Runtime.InteropServices.Marshal]::Copy([IntPtr]::Add($bits.Scan0, $y * $bits.Stride), $row, 0, $row.Length)
                    $writer.Write($row)
                }
            } finally { $level.UnlockBits($bits) }
        }
        if (-not [object]::ReferenceEquals($level, $canvas)) { $level.Dispose() }
        $writer.Flush()
    } finally {
        if ($stream) { $stream.Dispose() }
        $canvas.Dispose()
    }
    return 'preview.dds'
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
