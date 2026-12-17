# /// script
# requires-python = ">=3.11"
# dependencies = ["pytest"]
# ///
# ─── How to run ───
# After pnpm build: BLENDER_BIN=/absolute/blender uv run tests/distance.py -q -s
"""Exercise actual Sculta plans, Blender save/reopen and adversarial edits."""

import os
import subprocess
import sys
from pathlib import Path
from typing import Final

import pytest

PACKAGE: Final = Path(__file__).resolve().parents[1]
BUILD: Final = """
import {loadSculta} from 'sculta-3d';
import {planWithEngine} from './dist/core.js';
const source = `units("${process.argv[1]}")
plate=box(40,30,5) | cut(cyl(3,10,at=(6,-1,0)))
block=box(40,30,5)
sealed=box(4,2,1)|shell(0.1,open_top=false)
tray=box(4,2,1)|shell(0.1,open_top=true)
sub=box(1,1,1)|subsurf(1,crease=false)`;
const plan = planWithEngine(await loadSculta(),'0.4.7',{source});
process.stdout.write(JSON.stringify(plan));
"""


@pytest.mark.parametrize("unit", ["m", "cm", "mm", "um", "in", "ft"])
def test_reopened_geometry(unit: str, tmp_path: Path) -> None:
    plan = subprocess.run(
        ["node", "--input-type=module", "-e", BUILD, unit],
        cwd=PACKAGE,
        capture_output=True,
        timeout=20,
        check=True,
    )
    (tmp_path / "plan.json").write_bytes(plan.stdout)
    result = subprocess.run(
        [
            os.environ["BLENDER_BIN"],
            "-b",
            "--factory-startup",
            "--disable-autoexec",
            "--offline-mode",
            "--python-exit-code",
            "1",
            "--python",
            str(PACKAGE / "tests" / "distance_blender.py"),
        ],
        cwd=tmp_path,
        env={
            key: str(tmp_path) for key in ("HOME", "TMPDIR", "BLENDER_USER_RESOURCES")
        },
        timeout=60,
        text=True,
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    summary = next(
        line for line in result.stdout.splitlines() if line.startswith("geometry:")
    )
    print(summary)


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-p", "no:cacheprovider", *sys.argv[1:]]))
