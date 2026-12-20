#Requires -Version 7.4
param([Parameter(Mandatory)][ValidatePattern('^[A-Za-z][A-Za-z0-9]*( [A-Za-z0-9]+)*$')][string]$Project)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Join-Path (Split-Path (Split-Path $PSScriptRoot)) $Project
$cover = (Get-Content -Raw -LiteralPath (Join-Path $root 'fomod.json') | ConvertFrom-Json -AsHashtable).cover
if (!$cover) { throw "$Project/fomod.json has no cover section." }
$o = @{ Label = 'JUST CAUSE 2'; Accent = '#A5ECFF'; Background = '#0C1C2B'; Scale = 1; X = 0; Y = 0 }
foreach ($key in $cover.options.Keys) { $o[$key] = $cover.options[$key] }
$Output = Join-Path $root ($cover.output ?? 'artwork/cover.png')
if ($cover.source -match '^https://') {
    $Source = Join-Path (Split-Path $PSScriptRoot) "build/covers/$($cover.sha256).jpg"
    if (!(Test-Path -LiteralPath $Source)) {
        New-Item -ItemType Directory -Force (Split-Path $Source) | Out-Null
        Invoke-WebRequest $cover.source -OutFile $Source
    }
} else {
    # Local Steam screenshots are relative to the account's userdata folder.
    $steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath
    $Source = Get-ChildItem -Directory (Join-Path $steam 'userdata') |
        ForEach-Object { Join-Path $_.FullName $cover.source } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (!$Source) { throw "Missing Steam screenshot $($cover.source)." }
}
if ((Get-FileHash -LiteralPath $Source).Hash -ne $cover.sha256) { throw "Unexpected cover source $Source." }
$Label, $Accent, $Background, $Scale, $X, $Y, $Top, $Bottom, $Caption =
    $o.Label, $o.Accent, $o.Background, [double]$o.Scale, [int]$o.X, [int]$o.Y, $o.Top, $o.Bottom, $o.Caption
if (!$Top -or !$Bottom -or !$Caption) { throw 'Cover options need Top, Bottom and Caption.' }

function Write-CoverText($Text, $Face, $Left, $Height, $MaxWidth, $MaxHeight, $Ink, $Style = 0) {
    $family = [Drawing.FontFamily]::new($Face)
    $path = [Drawing.Drawing2D.GraphicsPath]::new()
    $matrix = [Drawing.Drawing2D.Matrix]::new()
    try {
        $path.AddString($Text, $family, $Style, 120, [Drawing.Point]::Empty, [Drawing.StringFormat]::GenericTypographic)
        $bounds = $path.GetBounds()
        $size = [Math]::Min($MaxWidth / $bounds.Width, $MaxHeight / $bounds.Height)
        $matrix.Translate($Left, $Height)
        $matrix.Scale($size, $size)
        $matrix.Translate(-$bounds.Left, -$bounds.Top)
        $path.Transform($matrix)
        $graphics.FillPath($Ink, $path)
    } finally {
        $matrix.Dispose()
        $path.Dispose()
        $family.Dispose()
    }
}

$photo = [Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Source).Path)
$canvas = [Drawing.Bitmap]::new(1280, 720, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
$graphics = [Drawing.Graphics]::FromImage($canvas)
$navy = [Drawing.ColorTranslator]::FromHtml($Background)
$highlight = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($Accent))
$cream = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#FFF6E6'))
$fade = [Drawing.Drawing2D.LinearGradientBrush]::new(
    [Drawing.Rectangle]::new(0, 0, 1280, 720), $navy, [Drawing.Color]::FromArgb(0, $navy), 0.0)
try {
    # Scale from a centred fill. Offsets are pixels on the final cover.
    $ratio = $Scale * [Math]::Max(1280 / $photo.Width, 720 / $photo.Height)
    $w = [Math]::Ceiling($ratio * $photo.Width)
    $h = [Math]::Ceiling($ratio * $photo.Height)
    $left = [Math]::Round((1280 - $w) / 2) + $X
    $topEdge = [Math]::Round((720 - $h) / 2) + $Y
    if ($left -gt 320 -or $left + $w -lt 1280 -or $topEdge -gt 0 -or $topEdge + $h -lt 720) {
        throw 'Source does not fill the frame. Increase Scale or adjust X and Y.'
    }
    $graphics.Clear($navy)
    $graphics.InterpolationMode = 'HighQualityBicubic'
    $graphics.PixelOffsetMode = 'Half'
    $graphics.DrawImage($photo, [Drawing.Rectangle]::new($left, $topEdge, $w, $h))
    $blend = [Drawing.Drawing2D.Blend]::new(6)
    $blend.Positions = [single[]](0, 0.25, 0.34, 0.48, 0.61, 1)
    $blend.Factors = [single[]](0, 0, 0.08, 0.78, 1, 1)
    $fade.Blend = $blend
    $graphics.FillRectangle($fade, 0, 0, 1280, 720)
    $graphics.SmoothingMode = 'AntiAlias'
    $graphics.FillRectangle($highlight, 80, 155, 32, 4)
    Write-CoverText $Label 'Segoe UI' 125 148 365 18 $highlight 1
    Write-CoverText $Top 'Impact' 80 214 415 100 $cream
    Write-CoverText $Bottom 'Impact' 80 329 415 94 $cream
    $graphics.FillRectangle($highlight, 80, 507, 445, 1)
    Write-CoverText $Caption 'Bahnschrift' 80 531 440 24 $cream
    $canvas.Save($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output), [Drawing.Imaging.ImageFormat]::Png)
} finally {
    $fade.Dispose()
    $cream.Dispose()
    $highlight.Dispose()
    $graphics.Dispose()
    $canvas.Dispose()
    $photo.Dispose()
}
