param(
    [Parameter(Mandatory)][string]$Archive,
    [string]$Schema,
    [switch]$Unified
)
$ErrorActionPreference = 'Stop'
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $Archive))
try {
    $xml = [xml]::new()
    $xml.Load($zip.GetEntry('fomod/ModuleConfig.xml').Open())
    $info = [xml]::new()
    $info.Load($zip.GetEntry('fomod/info.xml').Open())
    if ($info.fomod.Name -ne $xml.config.moduleName -or !$info.fomod.Author -or !$info.fomod.Description -or
        $info.fomod.Version -notmatch '^\d+\.\d+\.\d+(?:-preview)?$' -or
        !(Split-Path $Archive -Leaf).EndsWith("-$($info.fomod.Version).zip")) {
        throw "Missing or inconsistent metadata in $Archive"
    }
    if ($Schema) {
        $null = $xml.Schemas.Add($null, (Resolve-Path $Schema).Path)
        $xml.Validate($null)
    }
    foreach ($file in $xml.SelectNodes('//file')) {
        if (!$zip.GetEntry($file.source.Replace('\','/'))) { throw "Missing $($file.source)" }
    }
    if ($Unified) {
        $plugins = @($zip.Entries | Where-Object FullName -Like '*.asi')
        $requiredFiles = $xml.SelectNodes('/config/requiredInstallFiles/file')
        $settings = @($requiredFiles | Where-Object destination -Like '*.jc2settings.json')
        if ($settings.Count) {
            if ($settings.Count -ne 1 -or $xml.SelectSingleNode('/config/installSteps') -or
                $xml.SelectSingleNode('/config/conditionalFileInstalls') -or
                ($requiredFiles | Where-Object destination -Like '*.ini') -or $info.fomod.Version.EndsWith('-preview')) {
                throw 'Expected a single release with settings managed in game'
            }
            $reader = [IO.StreamReader]::new($zip.GetEntry($settings[0].source.Replace('\','/')).Open())
            try { $descriptor = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
            if ($descriptor.version -ne 1 -or !$descriptor.id -or !$descriptor.settings) {
                throw 'Invalid mod settings descriptor'
            }
            if ($descriptor.asi -and $descriptor.asi -notin $plugins.FullName) {
                throw "Missing declared plugin $($descriptor.asi)"
            }
            foreach ($plugin in $plugins) {
                if ($plugin.Name -ne $plugin.FullName -or !$requiredFiles.Where({
                    $_.source -eq $plugin.Name -and $_.destination -eq $plugin.Name
                })) { throw "Expected a required root plugin: $($plugin.Name)" }
            }
            if ($descriptor.frameworkVersion -and !$info.SelectSingleNode('/fomod/Requires[@name="Asset Composition"]')) {
                throw 'Missing Asset Composition mod rule'
            }
            if ($descriptor.author -and $descriptor.author -cne $info.fomod.Author) {
                throw 'Mods menu and FOMOD authors differ'
            }
            Write-Output "Validated $Archive"
            return
        }
        # Legacy installers predate settings descriptors and their plugin declarations.
        $pda = $info.fomod.Name -in @('Panau Map Tools', 'Black Market Improvements', 'Cut Content Dialogue', 'Cut Content Vehicles')
        if (!$pda -and ($plugins.Count -ne 1 -or $plugins[0].Name -ne $plugins[0].FullName)) {
            throw 'Expected one ASI at the root'
        }
        $manualIni = if ($info.fomod.Name -eq 'Black Market Improvements') { 'JC2BlackMarketWeaponIcons.ini' }
                     elseif ($pda) { 'JC2' + $info.fomod.Name.Replace(' ', '') + '.ini' }
                     else { [IO.Path]::ChangeExtension($plugins[0].Name, '.ini') }
        $requiredPlugin = @($requiredFiles | Where-Object {
            $_.source -eq $plugins[0].Name -and $_.destination -eq $plugins[0].Name
        })
        if ($pda) {
            $requiredPlugin = @($requiredFiles | Where-Object destination -Like '*.jc2mod.json')
            if (!($requiredFiles | Where-Object destination -Like '*.bin')) { throw 'Missing PDA payloads' }
            if ($manualIni -eq 'JC2PanauMapTools.ini') {
                foreach ($file in 'PanauMapTools.asi','PanauMapTools\settlements.csv','PanauMapTools\License.txt') {
                    if ($file -notin $requiredFiles.destination) { throw "Missing $file" }
                }
            } elseif ($info.fomod.Name -eq 'Black Market Improvements' -and $info.fomod.Version -like '0.3.*') {
                if ('BlackMarketImprovements.asi' -notin $requiredFiles.destination) { throw 'Missing Black Market wheel plugin' }
            } elseif ($plugins.Count) { throw 'Unexpected ASI in the icons package' }
        }
        $framework = $manualIni -eq 'JC2AssetComposition.ini'
        $controls = $manualIni -in @('JC2IndependentTether.ini','JC2Wingsuit.ini','JC2PanauRadio.ini')
        if ($controls -and @($requiredFiles | Where-Object destination -Like '*.jc2mod.json').Count -ne 1) {
            throw 'Missing required controls manifest'
        }
        $checks = $xml.SelectNodes('/config/moduleDependencies/fileDependency')
        foreach ($rule in $info.SelectNodes('/fomod/Requires')) {
            if (!$rule.GetAttribute('name') -or !$rule.GetAttribute('versionMatch')) { throw 'Incomplete mod requirement' }
        }
        $hasManifest = @($requiredFiles | Where-Object destination -Like '*.jc2mod.json').Count -gt 0
        if (($hasManifest -or $pda) -and !$info.SelectSingleNode('/fomod/Requires[@name="Asset Composition"]')) {
            throw 'Missing Asset Composition mod rule'
        }
        foreach ($check in $checks) {
            if ($check.file.Replace('/', '\') -in 'AssetComposition.asi','AssetComposition\compose.enabled') {
                throw 'A deployment prerequisite blocks batch installation. Use a mod rule for Asset Composition.'
            }
        }
        $hasOptions = $null -ne $xml.SelectSingleNode('/config/conditionalFileInstalls')
        $requiredIni = @($requiredFiles | Where-Object destination -Like '*.ini')
        if (!$zip.GetEntry($manualIni) -or $requiredPlugin.Count -ne 1 -or
            ($hasOptions -and $requiredIni.Count) -or
            (!$hasOptions -and ($requiredIni.Count -ne 1 -or $requiredIni[0].source -ne $manualIni -or $requiredIni[0].destination -ne $manualIni))) {
            throw "Expected a root $manualIni for manual installs and one required ASI in the FOMOD"
        }
        $preview = $info.fomod.Version.EndsWith('-preview')
        $logging = if ($preview) { '1' } else { '0' }
        $logFlags = @{}
        $logGroups = $xml.SelectNodes('//group[@name="Diagnostic Logging"]')
        if ($logGroups.Count -ne 1) { throw 'Expected one Diagnostic Logging group' }
        $lastPage = $xml.SelectSingleNode('/config/installSteps/installStep[last()]')
        $diagnostics = $lastPage.SelectNodes('optionalFileGroups/group')
        if ($lastPage.name -ne 'Diagnostics' -or $diagnostics.Count -ne 1 -or $diagnostics[0].name -ne 'Diagnostic Logging') {
            throw 'Expected only Diagnostic Logging on the final Diagnostics page'
        }
        if ($framework) {
            $settings = $xml.SelectNodes('/config/installSteps/installStep[@name="Settings"]/optionalFileGroups/group')
            foreach ($name in 'Asset Mode', 'Frame Profiler', 'Crash Dumps') {
                if ($name -notin $settings.name) { throw "Expected $name on the Asset Composition Settings page" }
            }
        }
        foreach ($option in $xml.SelectNodes('//group[@name="Diagnostic Logging"]/plugins/plugin')) {
            if ($option.name -match '\((vanilla|recommended)\)') { throw 'Diagnostic Logging is a mod setting' }
            if ($preview) { continue }
            $flag = $option.SelectSingleNode('conditionFlags/flag')
            $logFlagName = $flag.GetAttribute('name')
            $logFlags[$flag.InnerText] = switch -Regex ($option.name) {
                '^Errors Only$' { 'Errors' }
                '^Enabled(?: \(|$)' { '1' }
                '^Disabled(?: \(|$)' { '0' }
                default { throw "Unexpected logging choice $($option.name)" }
            }
        }
        if ($preview) {
            $choices = $logGroups[0].SelectNodes('plugins/plugin')
            if ($logGroups[0].type -ne 'SelectExactlyOne' -or $choices.Count -ne 2 -or
                $choices[0].name -ne 'Enabled' -or $choices[0].typeDescriptor.type.name -ne 'Required' -or
                $choices[1].name -ne 'Disabled' -or $choices[1].typeDescriptor.type.name -ne 'NotUsable' -or
                $logGroups[0].SelectSingleNode('plugins/plugin/conditionFlags')) {
                throw 'Expected one preview logging group with Enabled required and Disabled unavailable'
            }
        } else {
            $withoutMarker = $logGroups[0].SelectSingleNode('plugins/plugin[typeDescriptor/dependencyType/defaultType/@name="Recommended"]')
            $withMarker = $logGroups[0].SelectSingleNode('plugins/plugin[typeDescriptor/dependencyType/patterns/pattern[type/@name="Recommended" and dependencies/fileDependency/@file="JC2-Diagnostics-On.txt"]]')
            if ($logFlags.Count -ne (2 + [int]$framework) -or $withoutMarker.name -ne 'Disabled' -or $withMarker.name -ne 'Enabled') {
                throw 'Expected Disabled by default and Enabled with the diagnostics marker'
            }
        }
        $directInis = @{}
        foreach ($file in $xml.SelectNodes('//plugin/files/file')) {
            $source = $file.source.Replace('\','/')
            if ($file.destination -notmatch '^JC2PanauMapTools\\(FastTravel|RooftopMarkers)\.ini$' -or
                $source -notmatch ('^fomod/Options/' + $Matches[1] + '-[01]\.ini$')) {
                throw "Unexpected per-option INI $source"
            }
            $key = [IO.Path]::GetFileNameWithoutExtension($file.destination.Replace('\','/'))
            $directInis[$source] = "[Map]`n$key=$([int]$source.EndsWith('-1.ini'))`n"
        }
        $iniLogging = @{}
        foreach ($entry in $zip.Entries | Where-Object FullName -Like '*.ini') {
            if ($entry.FullName -ne $manualIni -and $entry.FullName -notlike 'fomod/Options/*.ini') {
                throw "Unexpected INI location $($entry.FullName)"
            }
            $reader = [IO.StreamReader]::new($entry.Open())
            try {
                $contents = $reader.ReadToEnd()
                if ($directInis.ContainsKey($entry.FullName)) {
                    if ($contents -cne $directInis[$entry.FullName]) { throw "Invalid option INI $($entry.FullName)" }
                    continue
                }
                if ($framework) {
                    $fields = ConvertFrom-StringData ($contents -replace '(?m)^(?:;|\[).*$', '')
                    if ($fields.Profiler -notin @('0', '1') -or $fields.ProfileKey -ne '10' -or
                        ($entry.FullName -eq $manualIni -and $fields.Profiler -ne '0')) { throw 'Invalid frame profiler configuration' }
                    if ($fields.SampleWorkers -ne $fields.FaultDump -or
                        ($fields.FaultDump -eq '0' -and $fields.DumpRetention -ne 'Latest')) { throw 'Invalid dump configuration' }
                }
                $settings = [regex]::Matches($contents, '(?m)^Logging=([^\r\n]*)')
                if ($settings.Count -ne 1 -or $settings[0].Groups[1].Value -notin @('0', '1', 'Errors')) {
                    throw "Expected one valid Logging setting in $($entry.FullName)"
                }
                $iniLogging[$entry.FullName] = $settings[0].Groups[1].Value
                if ($entry.FullName -eq $manualIni -and $iniLogging[$entry.FullName] -ne $logging) {
                    throw "Expected Logging=$logging in $($entry.FullName)"
                }
            } finally {
                $reader.Dispose()
            }
        }
    }
    $cover = $xml.config.moduleImage.path
    if ($Unified -and !$cover) { throw 'Missing FOMOD cover' }
    if ($cover) {
        if (!$zip.GetEntry($cover.Replace('\','/'))) { throw "Missing cover $cover" }
        foreach ($option in $xml.SelectNodes('//plugin')) {
            if ($option.image.path -ne $cover) { throw "Missing cover for $($option.name)" }
        }
    }

    $groups = $xml.SelectNodes('//group')
    if (!$groups.Count) {
        if (!$xml.SelectNodes('/config/requiredInstallFiles/*').Count) {
            throw 'Expected required assets'
        }
        Write-Output "$Archive passed required-file validation."
        return
    }
    $choices = @{}
    $defaults = @{}
    $visibility = @{}
    $branches = @{}
    foreach ($group in $groups) {
        if ($Unified -and $preview -and $group.name -eq 'Diagnostic Logging') { continue }
        $options = $group.SelectNodes('plugins/plugin')
        $defaultType = 'typeDescriptor/type[@name="Recommended" or @name="Required"]'
        if ($group.SelectSingleNode('plugins/plugin/typeDescriptor/dependencyType')) {
            $defaultType = if ($group.name -eq 'Diagnostic Logging') { 'typeDescriptor/dependencyType/defaultType[@name="Recommended"]' }
                           else { 'typeDescriptor/dependencyType/patterns/pattern/type[@name="Recommended"]' }
        }
        $default = $group.SelectNodes("plugins/plugin[$defaultType]")
        if ($group.type -ne 'SelectExactlyOne' -or $default.Count -ne 1) {
            throw "Expected one default for $($group.name)"
        }
        $visible = $group.SelectSingleNode('ancestor::installStep/visible/flagDependency')
        if ($visible) {
            if (!$choices.ContainsKey($visible.flag) -or $visible.value -notin $choices[$visible.flag]) {
                throw 'Unknown visibility condition'
            }
            $visibility[$group.SelectSingleNode('plugins/plugin/conditionFlags/flag').GetAttribute('name')] = $visible
            $branch = "$($visible.flag)=$($visible.value)"
            if (!$branches.ContainsKey($branch)) { $branches[$branch] = 1 }
            $branches[$branch] *= $options.Count
        }
        foreach ($option in $options) {
            $recommended = $null -ne $option.SelectSingleNode('typeDescriptor/type[@name="Recommended"]')
            if (!$option.description -or ($option.name.Contains('(recommended)') -ne $recommended)) {
                throw "Check description and label for $($group.name) / $($option.name)"
            }
            if ($options.Count -gt 2) {
                foreach ($other in $options) {
                    $label = $other.name -replace ' \(.*$', ''
                    if (!$option.description.Contains("$label - ")) { throw "Missing comparison for $label" }
                }
            }
        }
        $flags = $group.SelectNodes('plugins/plugin/conditionFlags/flag')
        if (!$flags.Count -and $Unified -and $group.SelectNodes('plugins/plugin/files/file').Count -eq $options.Count) {
            if (!$default[0].SelectSingleNode('files/file').source.EndsWith('-1.ini')) {
                throw "Expected enabled by default for $($group.name)"
            }
            continue
        }
        $key = $flags[0].GetAttribute('name')
        if ($choices.ContainsKey($key) -or $group.SelectNodes('plugins/plugin/conditionFlags/flag').Count -ne $options.Count) {
            throw "Invalid group $key"
        }
        $choices[$key] = @($flags | ForEach-Object { $_.InnerText })
        $defaults[$key] = $default[0].SelectSingleNode('conditionFlags/flag').InnerText
    }
    if (!$choices.Count) {
        if (!$xml.SelectSingleNode('/config/requiredInstallFiles/file[@destination="' + $manualIni + '"]') -or
            $xml.SelectSingleNode('/config/conditionalFileInstalls')) {
            throw 'Expected a required INI for the read-only installer'
        }
        Write-Output "$Archive passed read-only installer validation."
        return
    }

    # All groups on a conditional page are selected together.
    $count = 1
    foreach ($flag in $choices.Keys) {
        if ($visibility.ContainsKey($flag)) { continue }
        $ways = 0
        foreach ($value in $choices[$flag]) {
            $branch = "$flag=$value"
            $ways += if ($branches.ContainsKey($branch)) { $branches[$branch] } else { 1 }
        }
        $count *= $ways
    }
    $seen = @{}
    foreach ($pattern in $xml.SelectNodes('/config/conditionalFileInstalls/patterns/pattern')) {
        $conditions = $pattern.SelectNodes('dependencies/flagDependency')
        $selected = @{}
        foreach ($condition in $conditions) {
            $id = $condition.flag
            if ($condition.value -notin $choices[$id] -or $selected.ContainsKey($id)) { throw "Invalid flag $id" }
            $selected[$id] = $condition.value
        }
        foreach ($flag in $choices.Keys) {
            $condition = $visibility[$flag]
            $active = !$condition -or $selected[$condition.flag] -eq $condition.value
            if ($active -ne $selected.ContainsKey($flag)) { throw "Invalid visibility for $flag" }
        }
        $key = ($selected.Keys | Sort-Object | ForEach-Object { "$_=$($selected[$_])" }) -join ','
        if ($pattern.dependencies.operator -ne 'And' -or $seen.ContainsKey($key)) {
            throw "Overlapping or incomplete selection $key"
        }
        $seen[$key] = $true
        $inis = @($pattern.SelectNodes('files/file') | Where-Object destination -Like '*.ini')
        if ($inis.Count -ne 1) { throw "Expected one INI for $key" }
        if ($Unified) {
            $isDefault = !($selected.Keys | Where-Object { $selected[$_] -ne $defaults[$_] })
            if ($inis[0].destination -ne $manualIni -or ($isDefault -and $inis[0].source -ne $manualIni)) {
                throw "Unexpected INI mapping for $key"
            }
            $expectedLogging = if ($preview) { $logging } else { $logFlags[$selected[$logFlagName]] }
            if ($iniLogging[$inis[0].source.Replace('\','/')] -ne $expectedLogging) {
                throw "Unexpected Logging selection for $key"
            }
        }
    }
    if ($seen.Count -ne $count) { throw "Expected $count combinations, got $($seen.Count)" }
    Write-Output "$Archive passed $count combinations."
} finally {
    $zip.Dispose()
}
