# Just Cause 2 Support for Vortex

![Just Cause 2 Support for Vortex](artwork/cover.png)

Install classic Dropzone mods, ASI plugins, audio packs and archive mods from the same Vortex profile. Set up the ASI loader, apply the 4 GB patch and check for conflicts before launching Just Cause 2.

Vortex detects Steam and GOG Complete Edition installations. GOG gameplay and native plugin compatibility remain unverified.

## Why use this extension?

Just Cause 2 looks up loose files by filename. Two mods can replace the same texture even if one ships `Dropzone/Textures/Sky.dds` and the other ships `sky.dds`. This extension gives both files the same destination so you can pick the winner in Vortex.

| Feature | Basic Dropzone support | This extension |
| --- | --- | --- |
| Dropzone folders | Yes | Yes |
| Loose files | Varies by filename | Recognises supported file types |
| Optional components | Varies by installer | Select whole folders and check for overlaps |
| ASI plugins and INIs | Manual | Install through Vortex |
| ASI loader and 4 GB patch | Manual | Set up and manage as mods |
| Vulkan renderer | Manual | Optional DXVK and CUDAVK setup |
| Audio banks and archive pairs | Manual | Install FMOD banks and matching x_ ARC/TAB pairs |
| Conflict checks | Matching deployment paths | Also checks duplicate filenames and overlapping archive entries |
| Mod settings | Varies by mod | Separate settings per profile with Asset Composition |
| Troubleshooting | Manual | Check Setup and Last Launch |

## Installation

1. Install [Vortex](https://www.nexusmods.com/site/mods/1). Close Just Cause 2 and back up any manual mods.
2. Remove any other Just Cause 2 game extension. Drag this extension ZIP onto **Extensions** and restart Vortex.
3. Open **Games**, find **Just Cause 2** and select **Manage**.
4. Open **Mods** and select **Check Setup**. Choose the extras you want below.
5. [Browse Just Cause 2 mods](https://www.nexusmods.com/games/justcause2/mods), install your picks and select **Deploy Mods**.

**Upgrading?** Install the extension update before upgrading your mods to carry over supported INI and audio slider preferences for the active profile.

## Optional setup

| Option | When to use it |
| --- | --- |
| **Install ASI Loader** | Install [Ultimate ASI Loader](https://github.com/ThirteenAG/Ultimate-ASI-Loader) to run native plugins. |
| **Generate Patch** | Let JC2 address up to 4 GB of memory on 64-bit Windows. The patch contains your copy of the game executable. Keep it local. |
| **Install CUDAVK** | [CUDAVK](https://github.com/Neonalig/CUDAVK) adds experimental support for the original Bokeh Filter and GPU Water Simulation on non-NVIDIA cards, including AMD and Intel. Requires Vulkan 1.3. Choose **Create Both Mods** during DXVK setup or **Install CUDAVK** with DXVK 3.2.1 already installed. Enable both and deploy. |
| **Create DXVK Mod** | Try [DXVK](https://github.com/doitsujin/dxvk) on a [Vulkan-compatible GPU and driver](https://github.com/doitsujin/dxvk/wiki/Driver-support). Enable the mod and deploy to switch renderers. |
| **Find Framework** | Find [Asset Composition](https://github.com/Neonalig/JC2-Asset-Composition) when an installed mod needs the framework. |

We don't have AMD or Intel cards to test. How does CUDAVK work on yours? We'd appreciate a [report](https://github.com/Neonalig/CUDAVK/issues/new) with your GPU, driver version and what happened with GPU Water Simulation and Bokeh Filter. Working setups help just as much as bug reports.

DXVK may help with decal crashes on modern hardware. To keep DirectX and decals, [Bug Fixes](https://github.com/Neonalig/JC2-Bug-Fixes) skips invalid decal triangles. [Asset Composition 1.33.0](https://github.com/Neonalig/JC2-Asset-Composition) adds Monitor and Display Mode to Resolution Settings for either renderer.

Vortex manages the loader, patch, DXVK and CUDAVK as separate mods. Disable any of them and redeploy to undo that change.

## Installing mods

- **Choose Components** lets you pick a complete variant and any optional extras. Shared files stay included. If two choices replace the same file, Vortex asks you to pick one.
- **FOMOD installers** use the author's installation options. Supported local packages also supply their own cover, description and category.
- **Profiles** let you switch between mod setups. Deploy after switching to load the matching in-game Mods menu preferences for compatible Asset Composition mods.

## Troubleshooting

**A mod has no effect.** Open **Check Setup** to look for missing plugins, duplicate manual files and loose files overriding Asset Composition edits. If two packed archives replace the same entry, disable one or use a compatibility patch.

**The game closed unexpectedly.** Open **Last Launch** on the Mods page to review the exit code and available crash reports. Asset Composition can also provide plugin and callback details.

**Going back to vanilla?** Close the game and select **Purge Mods** to remove deployed files and restore the original executable after using the managed patch. Manually installed mods remain in place.

## For mod authors

See the [installation and mod author guide](GUIDE.md) for supported archive layouts, FOMOD packaging, dependency checks, custom artwork and settings descriptors.

## Credits

- [Vortex](https://github.com/Nexus-Mods/Vortex) by Nexus Mods
- [Ultimate ASI Loader](https://github.com/ThirteenAG/Ultimate-ASI-Loader) by ThirteenAG
- [DXVK](https://github.com/doitsujin/dxvk) by doitsujin and contributors

[MIT license](LICENSE).

Just Cause 2 &copy; 2010 Square Enix Ltd. Developed by Avalanche Studios. All game assets, trademarks and other third-party materials belong to their respective owners. This unofficial project is not affiliated with or endorsed by Square Enix or Avalanche Studios.
