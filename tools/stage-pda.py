"""Build the PDA payloads a project's fomod.json declares."""

from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import runpy
import sys


def ordered(tool, choice):
    initial = tool[choice["default"]]
    return (initial, *(value for value in tool[choice["values"]] if value != initial))


def stage_variants(builder, game, stage, mod, variants, stock):
    tool = runpy.run_path(str(builder))
    if variants is None:
        output = stage.parent / "pda.blz"
        output.write_bytes(tool["build"](game, None))
        copies = tool["member_copies"](game) if "member_copies" in tool else None
        stage_blz(stock, output, stage, mod, patches=True, member_copies=copies)
        return
    defaults = dict(sorted(tool["DEFAULTS"].items()))
    requires = variants.get("requires", {})
    choices = {key: ordered(tool, choice) for key, choice in variants.get("choices", {}).items()}
    target = stage / "AssetComposition" / "mods"
    payload = target / mod
    payload.mkdir(parents=True)
    build = tool["build"]
    atlas = tool.get("marker_atlas")
    if atlas:
        build = tool["build_scripts"]
        operation, data = atlas.operation(game, stock)
        (payload / (operation["payload_sha256"] + ".bin")).write_bytes(data)
    contributions = {}
    for bits, *picks in product(product("01", repeat=len(defaults)), *choices.values()):
        settings = dict(zip(defaults, (bit == "1" for bit in bits), strict=True))
        if any(settings[flag] and not settings[needed] for flag, needed in requires.items()):
            continue
        settings.update(zip(choices, picks))
        key = "".join(bits) + "".join(str(values.index(pick)) for values, pick in zip(choices.values(), picks))
        scratch = stage.parent / key
        scratch.mkdir()
        output = scratch / "pda.blz"
        output.write_bytes(build(game, None, settings))
        stage_blz(stock, output, scratch, mod, patches=True)
        folder = scratch / "AssetComposition" / "mods"
        entries = json.loads((folder / (mod + ".jc2mod.json")).read_bytes())["contributions"]
        for entry in entries:
            for op in entry["operations"]:
                data = (folder / mod / (op["payload_sha256"] + ".bin")).read_bytes()
                digest = sha256(data).hexdigest()
                op["payload_sha256"] = digest
                (payload / (digest + ".bin")).write_bytes(data)
        if atlas:
            entries[0]["operations"].append(operation)
        contributions[key] = entries
    options = {"file": variants["file"], "section": variants["section"], "flags": defaults}
    options["choices"] = choices
    options["requires"] = requires
    manifest = {"version": 1, "id": mod, "settings": options, "contributions": contributions}
    (target / (mod + ".jc2mod.json")).write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    project, game, stage = map(Path, sys.argv[1:4])
    build = json.loads((project / "fomod.json").read_text(encoding="utf-8"))["build"]
    builder = project / build["script"]
    sys.path.insert(0, str(builder.resolve().parent))
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Asset Composition/tools"))
    from pda_bundle import read_pda
    from stage_blz import stage_blz

    stock = read_pda(game)
    stage_variants(builder, game, stage, build["id"], build.get("variants"), stock)
    if build["id"] == "jc2.panau-map-tools" and (builder.parent / "heat_visibility.py").is_file():
        from heat_visibility import stage as stage_heat
        stage_heat(game, stage)
