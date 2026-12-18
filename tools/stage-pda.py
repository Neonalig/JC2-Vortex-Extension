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
        stage_blz(stock, output, stage, mod, patches=True)
        path = stage / "JC2AssetComposition/mods" / (mod + ".jc2mod.json")
        manifest = json.loads(path.read_text())
        manifest["settings"] = {"file": "JC2BlackMarketWeaponIcons", "section": "Icons", "flags": {"Enabled": True}}
        manifest["contributions"] = {"0": [], "1": manifest["contributions"]}
        path.write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
        return
    defaults = dict(sorted(tool["DEFAULTS"].items()))
    stem, section = ("JC2PanauMapTools", "Map")
    target = stage / "JC2AssetComposition" / "mods"
    payload = target / mod
    payload.mkdir(parents=True)
    choices = {}
    initial_mode = tool["DEFAULT_SHRINK_MODE"]
    modes = (initial_mode, *(mode for mode in tool["SHRINK_MODES"] if mode != initial_mode))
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
        stage_blz(stock, output, scratch, mod, patches=True)
        folder = scratch / "JC2AssetComposition" / "mods"
        entries = json.loads((folder / (mod + ".jc2mod.json")).read_bytes())["contributions"]
        for entry in entries:
            for op in entry["operations"]:
                data = (folder / mod / (op["payload_sha256"] + ".bin")).read_bytes()
                digest = sha256(data).hexdigest()
                op["payload_sha256"] = digest
                (payload / (digest + ".bin")).write_bytes(data)
        choices[key] = entries
    options = {"file": stem, "section": section, "flags": defaults}
    options["choices"] = {"ShrinkIcons": modes}
    options["requires"] = {"FogOfWar": "CloserZoom"}
    manifest = {"version": 1, "id": mod, "settings": options, "contributions": choices}
    (target / (mod + ".jc2mod.json")).write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    builder, game, stage = map(Path, sys.argv[1:4])
    mod = sys.argv[4]
    sys.path.insert(0, str(builder.resolve().parent))
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Asset Composition/tools"))
    from pda_bundle import read_pda
    from stage_blz import stage_blz

    stock = read_pda(game)
    stage_variants(builder, game, stage, mod, stock)
