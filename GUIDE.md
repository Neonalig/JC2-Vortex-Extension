# Just Cause 2 Support for Vortex

Supports Steam and GOG Complete Edition in Vortex 2.12.

Vortex checks Steam libraries, GOG installations and Windows registry entries. The original DVD uses Steam. Select the desired copy manually if both editions are installed. GOG detection uses the public install manifest. Gameplay testing and native plugin compatibility on GOG remain unverified.

## Install

1. Close JC2. Back up manual mods outside the game folder.
2. Remove the previous JC2 support extension if installed. Drop the new ZIP on Extensions and restart Vortex.
3. Open Games, find Just Cause 2 and select Manage. If detection fails, select the folder containing JustCause2.exe.
4. Select Fix on each setup notification with JC2 closed. The Mods page lists the patch and loader separately. Check Setup remains available in the Mods toolbar menu.

## Setup

- Fix downloads Win32 Ultimate ASI Loader 9.7.4 from GitHub through Vortex. The extension checks the ZIP and DLL hashes before enabling the mod. Existing dinput8.dll files block the shortcut. Check other loaders manually before adding a second one.
- Find Framework opens Nexus Mods when deployed manifests or mod settings need [Asset Composition](https://github.com/Neonalig/JC2-Asset-Composition). Install the framework and dependent mods together, then deploy. It requires a Win32 ASI loader supporting InitializeASI and the x86 Visual C++ runtime. The framework supplies compose.enabled.
- Generate Patch creates a User-Generated mod that enables 4 GB addressing on 64-bit Windows. It changes the Win32 large-address flag and recalculates the full PE checksum. This invalidates any Windows signature. Check Setup shows the build and logs its SHA-256.
- Purge Mods removes deployed files and restores the original executable from JustCause2.exe.vortex_backup. Deploy Mods reapplies enabled mods. After a Steam update, remove the old patch mod and generate a new one. Keep the generated patch local. It contains your copy of JustCause2.exe.
- Restore Original is only for legacy manual patches. It requires a matching JustCause2.exe.jc2-original or JustCause2.exe.Backup that reproduces the current executable exactly.
- Open Dropzone opens the live folder. The scan leaves manual files and generated caches in place.

## Optional Vulkan Renderer

DXVK translates Direct3D 10 to Vulkan and may help with decal crashes on modern hardware. To keep DirectX and decals, [Bug Fixes](https://github.com/Neonalig/JC2-Bug-Fixes) skips invalid decal triangles.

1. Close JC2. Accept the optional offer on first activation or choose Check Setup in the Mods toolbar, then Create DXVK Mod. Existing DXGI or Direct3D 10/11 wrappers block setup.
2. Confirm the download. Vortex checks the [DXVK 3.2.1 release](https://github.com/doitsujin/dxvk/releases/tag/v3.2.1) and the three Win32 DLLs against SHA-256 hashes. Setup imports a JC2 DXVK Win32 ZIP and stages the mod disabled. Use **Package DXVK Mod** in **Check Setup** to package an older managed install of the same release. Older source tarballs already in Downloads can be removed there.
3. Enable DXVK and deploy. Check for d3d10core.dll, d3d11.dll and dxgi.dll beside JustCause2.exe. Launch JC2 and check menus, overlays and gameplay.
4. To restore Direct3D, exit JC2, disable DXVK and redeploy. Check that all three files are gone.

CUDAVK adds experimental support for the original GPU Water Simulation and Bokeh Filter on non-NVIDIA GPUs, including AMD and Intel. Choose **Create Both Mods** during DXVK setup. If you already use the managed DXVK mod or have the same three DXVK 3.2.1 DLLs deployed, choose **Check Setup > Install CUDAVK**. [Asset Composition 1.33.0](https://github.com/Neonalig/JC2-Asset-Composition) adds Monitor and Display Mode to Resolution Settings for both renderers. Disable the old DXVK Display Preview and redeploy with DXVK enabled.

We don't have AMD or Intel cards to test. How does CUDAVK work on yours? We'd appreciate a [report](https://github.com/Neonalig/CUDAVK/issues/new) with your GPU, driver version and what happened with GPU Water Simulation and Bokeh Filter. Working setups help just as much as bug reports.

Vortex checks the [CUDAVK release](https://github.com/Neonalig/CUDAVK/releases/tag/v0.1.2) ZIP and the staged files against SHA-256 hashes. Enable both mods, deploy and turn on the effects in JC2. CUDAVK needs Vulkan 1.3 and replaces cudart.dll, cufft.dll and dxvk.conf. Disable CUDAVK and redeploy to restore the originals before removing DXVK.

DXVK requires a [compatible Vulkan GPU and driver](https://github.com/doitsujin/dxvk/wiki/Driver-support).
[Windows support is unofficial](https://github.com/doitsujin/dxvk/wiki/Windows). Performance varies. Remove the DXVK mod to repeat setup.

## Executable identification

| Exe | SHA-256 |
| --- | --- |
| Steam 1.0.0.2 build 251893, local original | 66893ec7e0dcce8e480a2db59b347f0605ef22253cd0438c747aa3788a160cda |
| Same Steam copy with NTCore 4 GB patch | c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5 |
| Steam 1.0.0.2 build 251893, second installation | 7648941a32c2007c0136ba77791803aacaa2ae9cb649ab5b6965f53acbad43b6 |
| Second Steam copy with 4 GB patch | 205806a00d6ef79cc7542cfdc3a48b14a45f7c3d225c55ce158b927952ff3cb4 |
| GOG 1.0.0.2 v1 and v2, original | 69e0899113fe053cf2b6b4f0bb284e3d352fdf89aa9219fb8948e29794de7c4e |

[Steam depot 8191](https://steamdb.info/depot/8191/) marks the executable as custom. Other copies can differ. [GOG builds](https://content-system.gog.com/products/1833855510/os/windows/builds?generation=2) 54788184799797594 and 59119235756068571 share the same executable hash in their file manifests.

Any structurally valid x86 PE32 application can be patched. Already enabled executables are left alone.

## Overrides

Install mod ZIPs on Mods. Use Vortex conflict rules or individual file overrides to pick winners. Deploy after changing rules. JC2 resolves loose files by case-insensitive basename. A nested Dropzone/Textures/Sky.dds and a loose sky.dds both deploy to dropzone/sky.dds.

- Common loose assets, ASI plugins, DLLs, INIs, sound/fmod banks and matching x_ ARC/TAB pairs are supported. Stock archive replacements are blocked.
- Put Win32 DLLs beside the game's executable or under scripts or plugins. Vortex keeps subfolders under scripts and plugins. DLLs next to an EXE or MSI are treated as tool dependencies and skipped.
- Package CFG, CONF and TOML files beside a DLL or ASI. Matching DAT and JSON files follow the plugin. For private dependencies, pair Example.dll or Example.asi with an Example folder. Example/lib/helper.dll keeps its path.
- For other file types or destinations, use a FOMOD with explicit file mappings. Vortex uses the package's ModuleConfig.xml instead of guessing paths.
- **Choose Components** installs whole folders. Check the selected folders before installing. Overlapping files require a single winner. For complex dependencies, use a FOMOD.
- Keep each x_ pair together. Check Setup reports shared archive entries. Disable one conflicting pair or use a compatibility patch. Vortex cannot merge packed entries.
- Move duplicate manual assets outside dropzone with JC2 closed. Reinstall the originals through Vortex for profile support. Purge Mods only removes managed files.
- The framework handles Controls, keymaps and supported frontend textures at launch. Loose frontend.blz and keymap_keyboard.bin files take priority. Asset Composition validates manifests. Check AssetComposition.log for rejected manifests and edits. Generated files stay outside Vortex management.
- Only install trusted plugins. ASI and DLL files run inside the game.

Check Setup reports duplicate settings IDs and missing plugins declared by settings files. On deployment, the extension reads `legacy` and `legacyOption` from version 1 settings files to import old INIs. Existing profile files take precedence.

## Setup checks

1. Check the Steam portrait in Games and the scorpion icon in the sidebar. Run Check Setup before deploying. Confirm the patch, loader and framework status.
2. Install two mods replacing the same texture from different folders. Choose a winner, deploy and check the texture in JC2.
3. Exit JC2, switch the winner and redeploy. Confirm the texture changes.
4. Install a manifest mod before Asset Composition in one batch. Enable both and deploy once. Start JC2 and check Controls and AssetComposition.log.
5. Exit JC2 and purge. Confirm managed files disappear and manual files remain. Redeploy before playing again.

For setup failures, include the JC2 setup check entries from vortex.log and the mod archive layout.

## Launch diagnostics

Asset Composition 0.7.1 records confirmed Exit to Windows requests in `AssetComposition.session`, even with logging off. Vortex flags missing confirmation as an unexpected exit even when Steam returns zero. A nonzero native exit or fresh crash report still triggers **View Diagnostics** after confirmation. Use **Last Launch** on the Mods page for the last completed run in this Vortex session. The notice clears after 30 seconds, on opening diagnostics, or when you deploy, switch profiles or launch again.

Asset Composition 0.7.5 adds loaded ASI plugins and tracked callbacks to **View Diagnostics**. The event thread raised the exception or requested shutdown. Other threads can be busy with unrelated work. The full log and dump include recent callbacks.

Vortex launches Steam copies through Steam when the client is closed or all three DXVK DLLs are deployed. This lets the Steam overlay load before Vulkan starts. Vortex passes your game arguments to Steam and warns if startup takes over 60 seconds. A quick close can also be a normal exit. The diagnostic dialog distinguishes first-chance exceptions, exit codes and saved dumps. Vortex reads local reports without sending them.

## FOMOD

Vortex handles fomod/ModuleConfig.xml. Use paths relative to the game folder. Set loose destinations to dropzone/ followed by the lowercase filename. The JC2 archive router does not run after a FOMOD selection.

Each ZIP supports Vortex and manual installation. For a manual install, extract the game files beside JustCause2.exe. The root INI has the recommended settings. You can skip the fomod folder.

Run `build-fomods.ps1` with PowerShell 7.4, Node 22, CMake and MSVC Win32 to package every sibling folder whose `fomod.json` has a `build` section. Use `-Project Wingsuit` to build just one, by folder name. Each ZIP appears in the corresponding `releases` folder. Reinstall in Vortex to change installer options.

### Project manifest

Each project's `fomod.json` holds its installer metadata, build and cover settings. The scripts hold no project names.

```json
{
  "name": "Parachute Improvements",
  "category": "Movement",
  "description": "Keep momentum during grapple launches.",
  "requires": { "Asset Composition": ">=0.7.5" },
  "build": { "kind": "cmake", "needs": ["vcpkg"], "configure": ["-DJC2_GAME_PATH:PATH={game}"] },
  "cover": { "source": "<URL or Steam screenshot path>", "sha256": "<hash>", "options": { "Top": "PARACHUTE", "Bottom": "IMPROVEMENTS", "Caption": "Keep your momentum" } }
}
```

| Key | Meaning |
| --- | --- |
| `name` | Mod name in `info.xml`. Defaults to the folder name. |
| `package` | ZIP name before the version. Defaults to the name with hyphens. Leave it out. |
| `category`, `description`, `requires` | Installer metadata. See Cross-mod dependencies. `description` is one or two sentences in printable ASCII, also shown as the Mods menu brief. Leave out the loader, framework and Mods menu sentences: the builder appends them in `info.xml`. |
| `build.kind` | `cmake` packages the CMake install stage. `pda` also stages PDA payloads from `build.script` under mod id `build.id`. `python` runs `build.script --game <path>`, which prints the ZIP path last. |
| `build.variants` | PDA only. Stages one payload per setting combination: `file` and `section` of the settings, `choices` naming builder constants (`{ "Key": { "values": "CONST", "default": "CONST" } }`) and `requires` flag pairs. Flags come from the builder's `DEFAULTS`. |
| `build.needs` | `game` requires `-GamePath`. `vcpkg` requires `VCPKG_ROOT` and links zlib and nlohmann-json statically. |
| `build.configure` | Extra CMake configure arguments. `{game}` becomes the game path. |
| `cover` | Cover artwork settings for `tools/new-cover.ps1`. |

The version comes from the CMake project version.

Change diagnostic logging in the in-game Mods menu.

Supply `-GamePath` with the Steam game directory for projects that need the retail archives. Use `-Project` to build one mod. PDA builders use Python 3.10 or later. Remove old loose PDA bundles before testing.

Set `VCPKG_ROOT` for projects that need vcpkg. Deploy Asset Composition 0.7.15 or later before installing dependent mods. Enable Startup Toasts for successful gameplay installer timings. Failures and timeouts appear automatically.

Recommended choices match the standalone settings. Vanilla marks the original game behaviour for that option. [Parachute Improvements](https://github.com/Neonalig/JC2-Parachute-Improvements) defaults to Glide Carry, Stock Pull and native Reel In. [Wingsuit](https://github.com/Neonalig/JC2-Wingsuit) defaults to standard flight with the booster off.

Local ZIPs supply their name, version, author, description and category through `fomod/info.xml`. Use `Groups/element` for the category name. A local PNG, JPEG or WebP in `ModuleConfig.xml` under `moduleImage` supplies the fallback cover. Nexus downloads retain listing metadata. Renaming a ZIP is safe. Reinstall previously added archives to refresh their metadata.

Wingsuit, [Independent Tether](https://github.com/Neonalig/JC2-Independent-Tether) and [Panau Radio](https://github.com/Neonalig/JC2-Panau-Radio) always install their controls manifests and declare Asset Composition as a Vortex dependency. Deploy Asset Composition before opening the installer to make Impact Voice and Radar Dots available.

### Cross-mod dependencies

For a version requirement, add `"requires": { "Example Mod": ">=1.2.0", "Another Mod": "2.0.0" }` to `fomod.json`. The builder writes each requirement inside `fomod/info.xml` in the ZIP.

```xml
<Requires name="Example Mod" versionMatch="&gt;=1.2.0"/>
```

The JC2 extension registers Vortex `requires` rules after the mod's first enabled deployment. Install local ZIPs together, enable them and deploy once. Use the target's logical filename. Local FOMOD ZIPs use the name in `info.xml`. Vortex handles version matching. Manual installs have no Vortex version record. Use `"files": ["Example.asi"]` for an install-time file check. Reserve file checks for files the installer itself needs. A runtime mod requirement must work before deployment.

Any JC2 FOMOD can use standard XML `fileDependency` checks when JC2 is the active game in Vortex. Use a deployed file's path relative to `JustCause2.exe`. For ASIs in the game root, `scripts` or `plugins`, the ASI filename alone also works. Deploy dependency mods before opening the installer. Files in staging alone count as missing.

```xml
<dependencyType>
  <defaultType name="Optional"/>
  <patterns>
    <pattern>
      <dependencies operator="And">
        <fileDependency file="Wingsuit.asi" state="Active"/>
        <fileDependency file="dropzone\example.dds" state="Active"/>
      </dependencies>
      <type name="Recommended"/>
    </pattern>
  </patterns>
</dependencyType>
```

Vortex's deployment manifest supplies the file paths for managed mods. The extension also checks manually installed ASIs in the loader folders and the Asset Composition marker. `Active` means the file is present in that inventory. `Missing` covers undeployed files. A dependency can target files from any mod by path.

The builder uses each mod's artwork/cover.png as the installer image and on every option. The editable PSD stays in the source repo.

The builder fills the Mods menu detail panel (Asset Composition 0.27.0). Set `description` and optionally `author` in `fomod.json`. The author defaults to the extension author. The builder writes `brief`, `author` and `cover` into the installed `.jc2settings.json` and installs a 640 x 360 cover as `AssetComposition/mods/<id>/cover.png`. Leave these fields out of the source descriptor.

## Categories

The extension adds local JC2 categories on activation and after Nexus category retrieval. Matching names reuse existing categories. The extension leaves installed mods and other games alone.

| New install | Category |
| --- | --- |
| [Bug Fixes](https://github.com/Neonalig/JC2-Bug-Fixes) | Bug Fixes |
| Parachute Improvements, Wingsuit and [Falling Control](https://github.com/Neonalig/JC2-Falling-Control) | Movement |
| Independent Tether | Grappling Hook |
| Asset Composition | Frameworks |
| 4 GB Patch, DXVK, CUDAVK | Performance |
| Ultimate ASI Loader | Utilities |
| Panau Radio and station packs | Audio |

## Build

Run `npm ci --ignore-scripts` once, then `build.ps1` with PowerShell 7. The offline build writes the support ZIP to releases/. The stylesheet targets the JC2 Nexus tile and thumbnail in Vortex 2.11 using the [Steam library capsule and app icon](https://steamdb.info/app/8190/info/). The game logo remains available as a fallback.

Run `node --test test.js "*.test.js"` with Node 22. Set JC2_STOCK to a clean supported executable, JC2_PACKAGE to an extracted extension directory, JC2_LOADER to the official 9.7.4 Win32 ZIP and JC2_DLL to its extracted dinput8.dll for the simulated deployment tests.
Set JC2_DXVK to the official dxvk-3.2.1.tar.gz to test Vulkan packaging, staging and deployment guards. Set JC2_CUDAVK to the pinned CUDAVK Win32 ZIP to test both setup paths. Set JC2_7Z to Vortex's bundled 7z.exe to test with the same ZIP tool.

[Extension guide](https://github.com/Nexus-Mods/Vortex/wiki/MODDINGWIKI-Developers-General-Creating-a-game-extension) | [Ultimate ASI Loader](https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/tag/v9.7.4) | [Loader license](vendor/LICENSE.txt) | [NTCore 4GB Patch](https://ntcore.com/4gb-patch/)

## Start a Win32 mod

Run from the extension folder with a project cover and the Asset Composition SDK in the sibling checkout.

```powershell
./tools/new-mod.ps1 -Name 'Example Mod' -Cover ./artwork/cover.png -Category Movement -Description 'Example movement controls.'
./build-fomods.ps1 -Project 'Example Mod'
```

Use a unique folder name. The starter creates a sibling directory and leaves existing projects alone.
Name the folder after the mod, with no JC2 prefix: the folder name is the display name. The ZIP is the name with hyphens (`Example-Mod-0.1.0.zip`). The ASI, log and licence file are the name without spaces (`ExampleMod.asi`, `ExampleMod.log`). The settings id is `jc2.` plus the name in lowercase with hyphens.
The starter initializes Git on main. Implement the feature in src/Plugin.cpp and add tests in tests/Smoke.cpp.
Declare settings in the `.jc2settings.json` descriptor for the in-game Mods menu. Keep its defaults in sync with the C++ defaults. Use `"control": "key"` for hotkeys (Asset Composition 0.10.0). Put diagnostic settings in the `Diagnostics` group; the menu shows it last. Do not add an `Enabled` setting.
To apply settings without a restart, re-read them when `jc2::LiveSettings::Changed()` returns true and toggle the log with `logFile.Enable`. Mark those settings `"apply": "resume"` or `"immediate"`, and startup-only ones `"launch"`. See the Asset Composition README.
Use only Just Cause 2 screenshots or official Just Cause 2 images for covers. Add gameplay checks to INSTALL.md before distribution.

Use the Asset Composition SDK rather than patching shared code. Each feature is documented in the Asset Composition README:

- Hook manager (`JC2Hooks.h`, 0.20.0): register on a shared hook site with ordering relations instead of patching it.
- Cheat menu (`JC2Cheats.h`, 0.20.0): add the mod's own page of actions, toggles and values.
- Runtime choices (`jc2::SetSettingChoices`, 0.18.0): fill a dropdown or toggles setting from installed packs. See Importers.
- Effects (`JC2Effects.h`, 0.22.0): spawn and move stock particle effects.
- Live settings (`jc2::LiveSettings`) and the live log (`jc2::logging::Live`): apply settings without a restart.

### Cover artwork

Record the source, SHA-256 and layout in the project's `fomod.json` `cover` section, then run tools/new-cover.ps1 to lay out a 1280 x 720 PNG. Local Steam screenshot paths start inside the account's userdata folder. Steam store screenshots come from app 8190. `options` takes `Top`, `Bottom`, `Caption`, and optionally `Label`, `Accent`, `Background`, `Scale`, `X` and `Y`, in pixels on the cover. `output` defaults to `artwork/cover.png`.

```powershell
./tools/new-cover.ps1 -Project 'Hoverboard'
```
The shared builder runs CTest and packages a Release build. Diagnostic logging is a setting in the Mods menu.

The template requires Asset Composition 0.27.3. Register gameplay setup through `jc2::ScheduleStartup`, recurring window work through `jc2::WatchWindow` and background polling through `jc2::WorkerScheduler`. Keep early registration for code needed to load game assets or protect startup. See the SDK in the Asset Composition repository.

Declare the minimum framework version in `frameworkVersion` in the settings descriptor. The packager adds it to the installer requirements.
Install a .jc2mod.json manifest and other runtime files under `AssetComposition/mods` from CMake. The package contains every staged file, so stage no INI or INSTALL.md.

## Packs

Each pack is a folder named by its ID with an optional pack.json: id, name, version, author, source, licence, description, image (a DDS inside the pack folder) and group. Packs install side by side as separate Vortex mods. In the owning mod's Mods menu page the pack setting opens a page listing Newest Pack, the built-in pack and every installed pack with its version, and a detail panel with the pack's description, credits and image. Choose a pack and Accept Changes.

Asset Composition 0.24.0 provides this through `sdk/JC2Packs.h`. See the Packs API section of the Asset Composition README for the full reference.

A pack kind is a folder under the game folder. Each subfolder is one pack and its folder name is the pack ID: 1 to 64 letters, digits, `-`, `+`, `.` or `_`, other than `Newest`.

```
<game>/AssetComposition/GraphicsOptions/WaterTextures/
  Base/   pack.json, normal_detail_a.dds, ...   built-in pack, shipped with the mod
  JC3/    pack.json, normal_detail_a.dds, ...   one installed pack per Vortex mod
```

Each pack folder holds `pack.json`. Every field is optional text; `id` must match the folder name. Kinds may add their own fields, read with `PackKind::Field`. A folder without `pack.json` falls back to `[Pack] Name=` in `pack.ini`, then its folder name. Asset Composition logs and skips a folder with a bad name, invalid JSON, a non-text field or a mismatched `id`.

```json
{"id": "JC3", "name": "Just Cause 3", "version": "0.13.0", "author": "Avalanche Studios", "source": "Imported from the user's Just Cause 3 install", "licence": "Personal use only. Do not redistribute.", "description": "Water normals, caustics and foam from Just Cause 3.", "image": "preview.dds"}
```

Declare the setting in the descriptor, then register a `jc2::PackKind` from a startup task with the setting, the root folder, the select mode and the built-in pack ID.

- **Single**: a `"choices": "runtime"` setting with `Newest` and the built-in ID as static choices. `Newest` picks the pack whose folder was created last. A saved pack that is not installed falls back to the built-in pack with a log line. The built-in folder is not listed as a choice. With fallback on, `Resolve(L"foam.dds")` returns a file the active pack lacks from the built-in folder.
- **Toggles**: a `"control": "toggles"` setting with one toggle per group. A pack's group is its `group` field made an ID (`Just Cause 4` is `just-cause-4`), or the pack ID. The setting stores the groups turned off, so new packs start on. `PackSet::Files` lists matching files in every pack in use.
- `inspect` runs per pack folder during a scan. It can rename the pack or set its group, or return false to leave the folder out.
- `changed` runs on the window thread after `Register` and whenever a save or rescan changes the packs in use. `Read`, `Resolve` and `Field` are thread safe.
- Asset Composition rescans when a root folder's write time changes, checked every two seconds, so a Vortex deploy shows up in game. `Rescan` scans at once.

## Importers

An importer turns files from the player's own copy of another game into an installable pack for one of our mods. Make one when the art, sound or data cannot be redistributed. The parent mod ships without it and lists whatever packs are installed.

### Parts

| Part | Where | Role |
| --- | --- | --- |
| `ImporterKit.ps1` | `tools/importer-template`, copied unchanged to each `<Project>/importer` | Parent metadata, Steam detection, the game folder prompt, tool downloads, SHA-256 checks, FOMOD, ZIP and the Vortex hand-off |
| `Import-<Source><Thing>.ps1` | `<Project>/importer` | One importer per source game: reads, verifies, converts, packages |
| `Import <Thing>.cmd` | `<Project>/importer` | Double-click launcher. With several importers it offers a numbered game choice |
| `importer.json` | `<Project>/importer` | Tool ZIP contents: `title`, `files`, `info` (parent metadata file name), `readme` (README.txt template), and `versionFile` when CMake reads the version from a file |
| `README.txt` | `<Project>/importer` | Template for the tool ZIP's README. `{name}`, `{version}` and `{package}` are filled in |
| `Build-ImporterZip.ps1` | `<Project>/importer` | Runs `tools/build-importer.ps1` for the project |

### Steps

1. Find the source files and record each path and the SHA-256 of the verified copy.
2. Run the starter. It refuses a project that already has an importer folder.

```powershell
./tools/new-importer.ps1 -Project 'Graphics Options' -Source JC3 -Game 'Just Cause 3' -AppId 225540 `
    -Marker 'archives_win64/game0.tab' -Thing 'Water Textures' -PackFolder 'AssetComposition/GraphicsOptions/WaterTextures'
```

3. Fill the TODOs in `Import-<Source><Thing>.ps1`: the source list and the conversion. Put heavy conversion in a C# file loaded with `Add-Type` and list it in `importer.json`.
4. In the parent mod, register the pack folder as a pack kind (see Packs).
5. Run `importer/Build-ImporterZip.ps1`, extract the tool ZIP, run the launcher against the real game, check the pack and decline the Vortex install.
6. Run `tools/test-importer-kit.ps1` before committing. It fails when a project's kit copy differs from the canonical one. `build-importer.ps1` refuses to package a drifted copy.

To change the kit, edit `tools/importer-template/ImporterKit.ps1`, copy it to every `<Project>/importer` and rerun each importer.

### Naming

| Item | Name |
| --- | --- |
| Script | `Import-<Source><Thing>.ps1`, such as `Import-JC3WaterTextures.ps1` |
| Launcher | `Import <Thing>.cmd`, such as `Import Water Textures.cmd` |
| Title line | `<Parent> - <Game> <Thing> Importer`, with the game named in full |
| Generated pack | `<package>-<Game>-<Thing>-<version>.zip`, such as `Graphics-Options-Just-Cause-3-Water-Textures-0.14.12.zip` |
| Pack name | The game in full, such as `Just Cause 3`, in `pack.json` `name` and the station or pack `group` |
| Pack folder | `<PackFolder>/<Source>`, the pack ID as the last folder |
| Tool ZIP | `<package>-<title>-<version>.zip`, from `importer.json` `title` |

### Prompts and output

Follow the sample importer's order. Every prompt has a parameter, and `-Unattended` takes the defaults or fails with the parameter to supply.

1. Resolve the output path first, so a clash fails before any work.
2. Print the title line, then ask `<Game> folder [<detected>]`. Enter takes the detected folder; a number picks from the listed installs.
3. Print one line per step (`Converting the JC3 water textures...`), `[n/N] <item>` per item and a `Write-Progress` bar for long loops.
4. Ask before downloading a tool: `Download <tool> from GitHub? [y/N]`. Pin the URL and SHA-256.
5. End with `Built the <Source> <thing> ZIP.` and the path, then the kit's Vortex hand-off: `Send the ZIP to Vortex? [y/N]`.

Errors are terminating `throw`s with a full sentence naming the fix, such as `Supply -Jc3Path to choose a supported Just Cause 3 installation.` The launcher pauses so the error stays on screen.

### Metadata

`build-importer.ps1` writes the `info` file (`<Parent>.json`) into the tool ZIP with the parent's name, package, version, author and category. The importer reads it with `Read-ImporterInfo` and passes it to `Write-PackFomod`:

- Name `<Parent> - <Source> <Thing>`, the parent's author, version and category.
- `Requires` the parent at its current version or later.
- The parent's cover, which the tool ZIP carries as `cover.png`.
- Description: what the pack holds and the requirement sentence.

A tool ZIP version always matches its parent's version. Rebuild it with every parent release.

### Pack descriptor

Write each pack's `pack.json` with `Write-PackInfo <folder> <name> <version> <author> <source> <licence> <group> <description> <image>`. The ID is the folder name; empty fields are left out. Give a one-line description and a preview from `Write-PackImage <folder> <layers>`, which draws images or bitmaps into a 256 px `preview.dds` and returns its name. Set `group` where the parent toggles packs by group, such as Panau Radio's station packs by source game. Keep any file the parent's loader still reads, such as `pack.ini` or Panau Radio's `station.xml` `pack` attribute. See Packs for how the parent lists them.

### Packaging

The tool ZIP holds the files in `importer.json`, `ImporterKit.ps1`, the parent metadata file, `cover.png`, `LICENSE` and `README.txt`. It goes in the parent's `releases/` folder and is a tool, not a mod: the README says so. Generated packs contain the player's game files and are never published. Keep `build/` inside each importer Git-ignored for test output.
