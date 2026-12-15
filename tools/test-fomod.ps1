param(
    [Parameter(Mandatory)][string]$Archive,
    [string]$Schema
)
$ErrorActionPreference = 'Stop'
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $Archive))
try {
    $xml = [xml]::new()
    $xml.Load($zip.GetEntry('fomod/ModuleConfig.xml').Open())
    if ($Schema) {
        $null = $xml.Schemas.Add($null, (Resolve-Path $Schema).Path)
        $xml.Validate($null)
    }
    foreach ($file in $xml.SelectNodes('//file')) {
        if (!$zip.GetEntry($file.source.Replace('\','/'))) { throw "Missing $($file.source)" }
    }

    $groups = $xml.SelectNodes('//group')
    $choices = @{}
    $count = 1
    foreach ($group in $groups) {
        $options = $group.SelectNodes('plugins/plugin')
        if ($group.type -ne 'SelectExactlyOne' -or $group.SelectNodes('plugins/plugin/typeDescriptor/type[@name="Recommended"]').Count -ne 1) {
            throw "Expected one default for $($group.name)"
        }
        $count *= $options.Count
        $flags = $group.SelectNodes('plugins/plugin/conditionFlags/flag')
        $key = $flags[0].GetAttribute('name')
        if ($choices.ContainsKey($key) -or $flags.Count -ne $options.Count) { throw "Invalid group $key" }
        $choices[$key] = @($flags | ForEach-Object { $_.InnerText })
    }

    $seen = @{}
    foreach ($pattern in $xml.SelectNodes('//pattern')) {
        $conditions = $pattern.SelectNodes('dependencies/flagDependency')
        $selected = @{}
        foreach ($condition in $conditions) {
            $id = $condition.flag
            if ($condition.value -notin $choices[$id] -or $selected.ContainsKey($id)) { throw "Invalid flag $id" }
            $selected[$id] = $condition.value
        }
        $key = ($selected.Keys | Sort-Object | ForEach-Object { $selected[$_] }) -join ','
        if ($pattern.dependencies.operator -ne 'And' -or $selected.Count -ne $groups.Count -or $seen.ContainsKey($key)) {
            throw "Overlapping or incomplete selection $key"
        }
        $seen[$key] = $true
        $inis = @($pattern.SelectNodes('files/file') | Where-Object destination -Like '*.ini')
        if ($inis.Count -ne 1) { throw "Expected one INI for $key" }
    }
    if ($seen.Count -ne $count) { throw "Expected $count combinations, got $($seen.Count)" }
    Write-Output "$Archive passed $count combinations."
} finally {
    $zip.Dispose()
}
