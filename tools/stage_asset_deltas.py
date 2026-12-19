"""Stage restart-time asset deltas and their in-game settings."""
from hashlib import sha256
from pathlib import Path
import json
import sys
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Asset Composition/tools"))
from delta import encode, decode


def source(hash_value, inflate=False, member=None):
    return {"hash": hash_value, **({"inflate": True} if inflate else {}),
            **({"member": member} if member else {})}


def patch(folder, asset, sources, base, updated, compressed=False):
    if base == updated:
        return []
    delta = encode(base, updated)
    if decode(base, delta) != updated:
        raise ValueError(f"Invalid delta for {asset}")
    digest = sha256(delta).hexdigest()
    (folder / (digest + ".bin")).write_bytes(delta)
    return [{"asset": asset, "schema": "jc2.asset-delta/1", "operations": [{
        "op": "patch-asset", "sources": sources, "expect_sha256": sha256(base).hexdigest(),
        "payload_sha256": digest, "deflate": compressed}]}]


def compatible_loose(entries, digest, replacements):
    if not entries:
        raise ValueError("A loose compatibility recipe requires an asset delta")
    entry = entries[0]["operations"][0]
    entry.setdefault("loose", []).append({
        "expect_sha256": digest,
        "replace": [{"before": before.hex(), "after": after.hex()}
                    for before, after in replacements]
    })
    return entries


def stage_manifest(stage, mod, variants, flags, choices, defaults, stem):
    data = {"version": 1, "id": mod,
            "settings": {"file": stem, "section": "General", "flags": flags,
                         "choices": choices, "defaults": defaults},
            "contributions": variants}
    (stage / "JC2AssetComposition/mods" / (mod + ".jc2mod.json")).write_text(
        json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")


def stage_descriptor(stage, mod, name, stem, version, framework_version, fields):
    settings = []
    for key, label, brief, default, values, *extra in fields:
        settings.append({"key": key, "label": label, "description": brief, "default": str(default),
                         "apply": "restart", **(extra[0] if extra else {}), "choices": [
                             {"value": str(value), "label": title, "description": description,
                              **({"chip": "Recommended"} if value == default else
                                 {"chip": "Vanilla"} if value == 0 else {})}
                             for value, title, description in values]})
    descriptor = {"version": 1, "id": mod, "name": name, "section": "General",
                  "modVersion": version, "frameworkVersion": framework_version, "legacy": stem + ".ini", "settings": settings}
    (stage / "JC2AssetComposition/mods" / (mod + ".jc2settings.json")).write_text(
        json.dumps(descriptor, indent=2) + "\n", encoding="utf-8")
