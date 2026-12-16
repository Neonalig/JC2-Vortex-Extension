"""Build the PDA payloads selected by the installed INI."""

from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import runpy
import subprocess
import sys


def stage_map(builder, game, stage, mod, stock):
    tool = runpy.run_path(str(builder))
    defaults = dict(sorted(tool["DEFAULTS"].items()))
    target = stage / "JC2AssetComposition" / "mods"
    payload = target / mod
    payload.mkdir(parents=True)
    choices = {}
    for bits in product("01", repeat=len(defaults)):
        settings = dict(zip(defaults, (bit == "1" for bit in bits), strict=True))
        if settings["FogOfWar"] and not settings["CloserZoom"]:
            continue
        key = "".join(bits)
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
    manifest = {"version": 1, "id": mod, "settings": {
        "file": "JC2PanauMapTools", "section": "Map", "flags": defaults,
        "requires": {"FogOfWar": "CloserZoom"}
    }, "contributions": choices}
    (target / (mod + ".jc2mod.json")).write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")
    settings = "".join(f"{key}={int(value)}\n" for key, value in defaults.items())
    (stage / "JC2PanauMapTools.ini").write_text("[Map]\n" + settings + "Logging=0\n", encoding="ascii")


if __name__ == "__main__":
    builder, game, stage = map(Path, sys.argv[1:4])
    mod = sys.argv[4]
    sys.path.insert(0, str(builder.resolve().parent))
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Asset Composition/tools"))
    from pda_bundle import read_pda
    from stage_blz import stage_blz

    stock = read_pda(game)
    if mod == "jc2.panau-map-tools":
        stage_map(builder, game, stage, mod, stock)
    else:
        output = stage.parent / "pda.blz"
        subprocess.run([sys.executable, "-B", builder, game, output], check=True)
        stage_blz(stock, output, stage, mod)
        (stage / "JC2BlackMarketWeaponIcons.ini").write_text("[Icons]\nLogging=0\n", encoding="ascii")
