"""Build a PDA mod and stage its changes for Asset Composition."""

from pathlib import Path
import subprocess
import sys


if __name__ == "__main__":
    builder, game, stage, mod = sys.argv[1:]
    sys.path.insert(0, str(Path(builder).resolve().parent))
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Asset Composition/tools"))
    from pda_bundle import read_pda
    from stage_blz import stage_blz

    output = Path(stage).parent / "pda.blz"
    subprocess.run([sys.executable, "-B", builder, game, output], check=True)
    stage_blz(read_pda(Path(game)), output, Path(stage), mod)
