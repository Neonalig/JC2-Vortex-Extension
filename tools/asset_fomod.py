"""Package asset-only installer pages using the shared Vortex template."""

import json
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as xml


def package(config, title, author, version, description, category, cover, vanilla):
    for plugin in config.iter("plugin"):
        label = plugin.get("name")
        if plugin.find("typeDescriptor/type").get("name") == "Recommended":
            label += " (recommended)"
        if plugin.get("name") in vanilla:
            label += " (vanilla)"
        plugin.set("name", label)
    xml.indent(config)
    body = "".join(xml.tostring(child, encoding="unicode") for child in config)
    info = dict(author=author, version=version, description=description, category=category)
    script = "require('./fomod-package.js').writePackage(...JSON.parse(require('fs').readFileSync(0,'utf8')))"
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run(["node", "-e", script], cwd=Path(__file__).resolve().parents[1], check=True,
                       input=json.dumps([folder, title, body, info, cover]).encode())
        return tuple((Path(folder) / "fomod" / name).read_bytes() for name in ("ModuleConfig.xml", "info.xml"))
