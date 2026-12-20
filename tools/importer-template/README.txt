{name} {version} __SOURCE__ __THINGLOWER__ importer

This script is a tool, not a mod. Do not install this ZIP in Vortex.

1. Install PowerShell 7.2 or later from https://aka.ms/powershell if you do not have it.
2. Extract this ZIP to a folder.
3. Double-click Import __THING__.cmd.
   The importer finds __GAME__ on Steam and asks you to confirm the folder.
4. Answer y to send the generated ZIP to Vortex, or in Vortex select Just Cause 2 and use
   Install From File on {package}-__SOURCE__-__THINGFILE__-{version}.zip.

The script also runs from PowerShell: .\Import-__SOURCE____THINGID__.ps1
Use -GamePath, -OutputPath, -InstallInVortex and -Unattended to skip the prompts.

Packs install side by side. Choose one under Mods > {name} in game.
The generated ZIP contains files from your copy of the game: keep it local.
