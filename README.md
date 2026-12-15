# Just Cause 2 Support for Vortex

Steam and GOG Complete Edition. Preview for Vortex 2.11.

Vortex checks Steam libraries, GOG installations and Windows registry entries. The original DVD uses Steam. Select the desired copy manually if both editions are installed. GOG detection uses the public install manifest. Gameplay testing and native plugin compatibility on GOG remain unverified.

## Install

1. Close JC2. Back up manual mods outside the game folder.
2. Remove the previous JC2 support extension if installed. Drop the new ZIP on Extensions and restart Vortex.
3. Open Games, find Just Cause 2 and select Manage. If detection fails, select the folder containing JustCause2.exe.
4. Open Mods and select Check Setup. Enable and deploy any dependencies installed from the dialog.

## Setup

- Install Loader downloads Win32 Ultimate ASI Loader 9.7.4 from GitHub through Vortex. The extension checks the ZIP's SHA-256 before starting installation. Existing dinput8.dll files block the shortcut. Check other loaders manually before adding a second one.
- Find Framework opens Nexus Mods when deployed manifests need JC2 Asset Composition. Install the framework separately. It requires a Win32 ASI loader supporting InitializeASI and the x86 Visual C++ runtime. The framework supplies compose.enabled.
- Apply Patch enables 4 GB addressing on 64-bit Windows. It changes the Win32 large-address flag and recalculates the full PE checksum. This invalidates any Windows signature. An unrecognized build may fail to launch. Check Setup shows the build and logs its SHA-256.
- Restore Original requires a matching JustCause2.exe.jc2-original backup or JustCause2.exe.Backup. Additional builds use a hash suffix. Restoring is available only if patching the backup reproduces the current executable exactly. The patch affects every profile and survives Purge Mods. Store updates or file verification may revert it.
- Open Dropzone opens the live folder. The scan leaves manual files and generated caches in place.

## Executable identification

| Exe | SHA-256 |
| --- | --- |
| Steam 1.0.0.2 build 251893, local original | 66893ec7e0dcce8e480a2db59b347f0605ef22253cd0438c747aa3788a160cda |
| Same Steam copy with NTCore 4 GB patch | c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5 |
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

## FOMOD

Vortex handles fomod/ModuleConfig.xml. Use paths relative to the game folder. Set loose destinations to dropzone/ followed by the lowercase filename. The JC2 archive router does not run after a FOMOD selection.

Run build-fomods.ps1 with PowerShell 7.4, Node 22, CMake and MSVC Win32 to build the four sibling INI mods. Each ZIP appears in the corresponding releases folder. The first choice in each group matches the source INI. Reinstall to change options. Manual edits to the deployed INI can be lost on reinstall.

Install Asset Composition separately for Tether and Wingsuit. The framework owns compose.enabled. Disabling Wingsuit in the installer also omits its Controls manifest.

## Build

Run build.ps1 with PowerShell 7. The offline build writes the support ZIP to releases/. The stylesheet targets the JC2 Nexus tile and thumbnail in Vortex 2.11 using the [Steam library capsule and app icon](https://steamdb.info/app/8190/info/). The game logo remains available as a fallback.

Run node --test test.js with Node 22. Set JC2_STOCK to a clean supported executable for the patch round trip. Set JC2_PACKAGE to a freshly extracted extension directory and JC2_LOADER to the official 9.7.4 Win32 ZIP to test the package and verified download flow.

[Extension guide](https://github.com/Nexus-Mods/Vortex/wiki/MODDINGWIKI-Developers-General-Creating-a-game-extension) | [Ultimate ASI Loader](https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/tag/v9.7.4) | [Loader license](vendor/LICENSE.txt) | [NTCore 4GB Patch](https://ntcore.com/4gb-patch/)
