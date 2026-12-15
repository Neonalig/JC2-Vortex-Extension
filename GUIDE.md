# Just Cause 2 Support for Vortex

Steam and GOG Complete Edition. Preview for Vortex 2.11.

Vortex checks Steam libraries, GOG installations and Windows registry entries. The original DVD uses Steam. Select the desired copy manually if both editions are installed. GOG detection uses the public install manifest. Gameplay testing and native plugin compatibility on GOG remain unverified.

## Install

1. Close JC2. Back up manual mods outside the game folder.
2. Remove the previous JC2 support extension if installed. Drop the new ZIP on Extensions and restart Vortex.
3. Open Games, find Just Cause 2 and select Manage. If detection fails, select the folder containing JustCause2.exe.
4. Select Fix on each setup notification with JC2 closed. The Mods page lists the patch and loader separately. Check Setup remains available in the Mods toolbar menu.

## Setup

- Fix downloads Win32 Ultimate ASI Loader 9.7.4 from GitHub through Vortex. The extension checks the ZIP and DLL hashes before enabling the mod. Existing dinput8.dll files block the shortcut. Check other loaders manually before adding a second one.
- Find Framework opens Nexus Mods when deployed manifests need JC2 Asset Composition. Install the framework separately. It requires a Win32 ASI loader supporting InitializeASI and the x86 Visual C++ runtime. The framework supplies compose.enabled.
- Generate Patch creates a User-Generated mod that enables 4 GB addressing on 64-bit Windows. It changes the Win32 large-address flag and recalculates the full PE checksum. This invalidates any Windows signature. An unrecognized build may fail to launch. Check Setup shows the build and logs its SHA-256.
- Purge Mods removes deployed files and restores the original executable from JustCause2.exe.vortex_backup. Deploy Mods reapplies enabled mods. After a Steam update, remove the old patch mod and generate a new one. Keep the generated patch local. It contains your copy of JustCause2.exe.
- Restore Original is only for legacy manual patches. It requires a matching JustCause2.exe.jc2-original or JustCause2.exe.Backup that reproduces the current executable exactly.
- Open Dropzone opens the live folder. The scan leaves manual files and generated caches in place.

## Executable identification

| Exe | SHA-256 |
| --- | --- |
| Steam 1.0.0.2 build 251893, local original | 66893ec7e0dcce8e480a2db59b347f0605ef22253cd0438c747aa3788a160cda |
| Same Steam copy with NTCore 4 GB patch | c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5 |
| Steam 1.0.0.2 build 251893, second installation | 7648941a32c2007c0136ba77791803aacaa2ae9cb649ab5b6965f53acbad43b6 |
| Second Steam copy with 4 GB patch | 205806a00d6ef79cc7542cfdc3a48b14a45f7c3d225c55ce158b927952ff3cb4 |
| GOG 1.0.0.2 v1 and v2, original | 69e0899113fe053cf2b6b4f0bb284e3d352fdf89aa9219fb8948e29794de7c4e |

[Steam depot 8191](https://steamdb.info/depot/8191/) marks the executable as custom. Other copies can differ. [GOG builds](https://content-system.gog.com/products/1833855510/os/windows/builds?generation=2) 54788184799797594 and 59119235756068571 share the same executable hash in their file manifests.

Unknown hashes require a structurally valid x86 PE32 application with JC2 resource strings and explicit confirmation. These checks do not authenticate the publisher. Already enabled executables are left alone. A compatible PE header does not guarantee that an ASI plugin supports the same game build.

## Overrides

Install mod ZIPs on Mods. Use Vortex conflict rules or individual file overrides to pick winners. Deploy after changing rules. JC2 resolves loose files by case-insensitive basename. A nested Dropzone/Textures/Sky.dds and a loose sky.dds both deploy to dropzone/sky.dds.

- Common loose assets, ASI plugins, INIs, known loader DLLs, JC2 DLLs, sound/fmod banks and matching x_ ARC/TAB pairs are supported. Stock archive replacements are blocked. Unsupported files are skipped. Check unusual packages before deploying.
- Choose Variant selects a source for duplicate destinations. The same folder wins for matching option sets. Unique files from all folders still install. Repackage complex optional components separately.
- Keep each x_ pair together. Check Setup reports shared archive entries. Disable one conflicting pair or use a compatibility patch. Vortex cannot merge packed entries.
- Move duplicate manual assets outside dropzone with JC2 closed. Reinstall the originals through Vortex for profile support. Purge Mods only removes managed files.
- The framework handles Controls, keymaps and supported frontend textures at launch. Loose frontend.blz and keymap_keyboard.bin files take priority. Check JC2AssetComposition.log for rejected edits. Generated files stay outside Vortex management.
- Only install trusted plugins. ASI and DLL files run inside the game.

## Preview checks

1. Check the Steam portrait in Games and the scorpion icon in the sidebar. Run Check Setup before deploying. Confirm the patch, loader and framework status.
2. Install two mods replacing the same texture from different folders. Choose a winner, deploy and check the texture in JC2.
3. Exit JC2, switch the winner and redeploy. Confirm the texture changes.
4. Deploy a manifest mod with both dependencies. Start JC2 and check Controls and JC2AssetComposition.log.
5. Exit JC2 and purge. Confirm managed files disappear and manual files remain. Redeploy before playing again.

For setup failures, include the JC2 setup check entries from vortex.log and the mod archive layout.

## Launch diagnostics

When Vortex sees a quick close, a fresh JC2 crash report or an exit recorded by Grapple Aim Assist, it offers **View Diagnostics**. The dialog points to updated mod logs, the Vortex log, and any available Windows report or dump. The Grapple Aim Assist preview log can include the exit stack even when Windows leaves no dump.

Launch monitoring follows the JC2 process tracked by Vortex. A quick close can also be a normal exit. The extension reads existing reports and dumps without creating or sending them.

## FOMOD

Vortex handles fomod/ModuleConfig.xml. Use paths relative to the game folder. Set loose destinations to dropzone/ followed by the lowercase filename. The JC2 archive router does not run after a FOMOD selection.

Each ZIP supports Vortex and manual installation. For a manual install, extract the game files beside JustCause2.exe. The root INI has the recommended settings. You can skip the fomod folder.

Run `build-fomods.ps1` with PowerShell 7.4, Node 22, CMake and MSVC Win32 to package the sibling ASI projects. Use `-Project Wingsuit` to build just one. Choose one configuration per run. `-Configuration Release` produces a release ZIP with Diagnostic Logging off by default. `-Configuration Debug` produces a preview ZIP with logging on by default. Both installers offer both logging choices. The root INI uses the build default for manual installations. Each ZIP appears in the corresponding `releases` folder. Reinstall in Vortex to change options. Manual edits to the deployed INI can be lost on reinstall.

Set `VCPKG_ROOT` for Asset Composition. The framework ships as a plain ZIP. Asset-only mods and radio station packs use their own tools.

Recommended choices match the standalone settings. Vanilla marks the original game behaviour for that option. Parachute Improvements defaults to Glide Carry, Stock Pull and native Reel In. Wingsuit defaults to standard flight with the booster off.

Keep the ZIP names intact for local Vortex metadata. Each package also includes the mod name, version, author and description in `fomod/info.xml`. Nexus downloads use listing metadata.

Independent Tether and Wingsuit work standalone. Install Asset Composition separately for the Controls entries. The current previews preselect Asset Composition when both its ASI and `JC2AssetComposition/compose.enabled` are present. Otherwise they preselect Standalone. The choice stays editable.

### Cross-mod dependencies

Any JC2 FOMOD can use standard XML `fileDependency` checks when JC2 is the active game in Vortex. Use a deployed file's path relative to `JustCause2.exe`. For ASIs in the game root, `scripts` or `plugins`, the ASI filename alone also works. Deploy dependency mods before opening the installer. Files in staging alone count as missing.

```xml
<dependencyType>
  <defaultType name="Optional"/>
  <patterns>
    <pattern>
      <dependencies operator="And">
        <fileDependency file="JC2Wingsuit.asi" state="Active"/>
        <fileDependency file="dropzone\example.dds" state="Active"/>
      </dependencies>
      <type name="Recommended"/>
    </pattern>
  </patterns>
</dependencyType>
```

Vortex's deployment manifest supplies the file paths for managed mods. The extension also checks manually installed ASIs in the loader folders and the Asset Composition marker. `Active` means the file is present in that inventory. `Missing` covers undeployed files. A dependency can target files from any mod by path.

The builder uses each mod's artwork/cover.png as the installer image and on every option. The editable PSD stays in the source repo.

## Categories

The extension adds local JC2 categories on activation and after Nexus category retrieval. Matching names reuse existing categories. The extension leaves installed mods and other games alone.

| New install | Category |
| --- | --- |
| JC2 Bug Fixes | Bug Fixes |
| Parachute Improvements, Wingsuit and Falling Control | Movement |
| Independent Tether | Grappling Hook |
| JC2 Asset Composition | Frameworks |
| JC2 4 GB Patch | Performance |
| Ultimate ASI Loader | Utilities |
| Enhanced Edition Active FOMOD | Overhauls |

## Build

Run build.ps1 with PowerShell 7. The offline build writes the support ZIP to releases/. The stylesheet targets the JC2 Nexus tile and thumbnail in Vortex 2.11 using the [Steam library capsule and app icon](https://steamdb.info/app/8190/info/). The game logo remains available as a fallback.

Run node --test test.js with Node 22. Set JC2_STOCK to a clean supported executable, JC2_PACKAGE to an extracted extension directory, JC2_LOADER to the official 9.7.4 Win32 ZIP and JC2_DLL to its extracted dinput8.dll for the simulated deployment tests.

[Extension guide](https://github.com/Nexus-Mods/Vortex/wiki/MODDINGWIKI-Developers-General-Creating-a-game-extension) | [Ultimate ASI Loader](https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/tag/v9.7.4) | [Loader license](vendor/LICENSE.txt) | [NTCore 4GB Patch](https://ntcore.com/4gb-patch/)
