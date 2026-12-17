"""Build the PDA payloads selected by the installed INI."""

from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import runpy
import sys


def stage_variants(builder, game, stage, mod, stock):
    tool = runpy.run_path(str(builder))
    if mod == "jc2.black-market-weapon-icons":
        output = stage.parent / "pda.blz"
        output.write_bytes(tool["build"](game, None))
        stage_blz(stock, output, stage, mod)
        return
    defaults = dict(sorted(tool["DEFAULTS"].items()))
    stem, section = ("JC2PanauMapTools", "Map")
    target = stage / "JC2AssetComposition" / "mods"
    payload = target / mod
    payload.mkdir(parents=True)
    choices = {}
    modes = tool["SHRINK_MODES"]
    for bits, mode in product(product("01", repeat=len(defaults)), modes):
        settings = dict(zip(defaults, (bit == "1" for bit in bits), strict=True))
        if settings["FogOfWar"] and not settings["CloserZoom"]:
            continue
        settings["ShrinkIcons"] = mode
        key = "".join(bits) + str(modes.index(mode))
        scratch = stage.parent / key
        scratch.mkdir()
        output = scratch / "pda.blz"
        output.write_bytes(tool["build"](game, None, settings))
        stage_blz(stock, output, scratch, mod)
        folder = scratch / "JC2AssetComposition" / "mods"
        entries = json.loads((folder / (mod + ".jc2mod.json")).read_bytes())["contributions"]
        for entry in entries:
            for op in entry["operations"]:
                data = (folder / mod / (op["expect_sha256"] + ".bin")).read_bytes()
                digest = sha256(data).hexdigest()
                op["payload_sha256"] = digest
                (payload / (digest + ".bin")).write_bytes(data)
        choices[key] = entries
    options = {"file": stem, "section": section, "flags": defaults}
    options["choices"] = {"ShrinkIcons": modes}
    options["requires"] = {"FogOfWar": "CloserZoom"}
    manifest = {"version": 1, "id": mod, "settings": options, "contributions": choices}
    (target / (mod + ".jc2mod.json")).write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
    settings = "".join(f"{key}={int(value)}\n" for key, value in defaults.items())
    settings += f"; 0 None, 1 Player, 2 Everything\nShrinkIcons={tool['DEFAULT_SHRINK_MODE']}\nShowSAMs=1\n"
    settings += "; 0 Never, 1 Discovered, 2 Always, 3 With Settlement Targets, 4 100% Completion\nFactionItems=4\nRadarDots=1\n"
    settings += "SnapToDots=0\nPreciseHover=1\n"
    settings += "; FastTravel=0\n; RooftopMarkers=0\n"
    (stage / (stem + ".ini")).write_text(f"[{section}]\n" + settings + "Logging=0\n", encoding="ascii")


if __name__ == "__main__":
    builder, game, stage = map(Path, sys.argv[1:4])
    mod = sys.argv[4]
    sys.path.insert(0, str(builder.resolve().parent))
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Asset Composition/tools"))
    from pda_bundle import read_pda
    from stage_blz import stage_blz

    stock = read_pda(game)
    stage_variants(builder, game, stage, mod, stock)
