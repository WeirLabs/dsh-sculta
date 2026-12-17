# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
# ─── How to run ───
# In a private job directory with plan.json, use Blender's bundled Python:
# blender -b --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 --python /absolute/main.py -- SHA256
"""Fixed Blender job entry point. Only the input digest travels on argv."""

import sys

sys.dont_write_bytecode = True

import hashlib
import json
import math
import os
import re
import stat
from pathlib import Path
from typing import Final

# Never import job-provided modules. Blender's isolated runtime supplies bpy.
sys.path[:] = [
    str(Path(__file__).resolve().parent),
    *(p for p in sys.path if p and Path(p).resolve() != Path.cwd()),
]

import bpy
from contract import Plan, ProtocolError
from contract_decode import MAX_BYTES, decode

OUTPUT: Final = Path.cwd() / "output.blend"
RESULT: Final = Path.cwd() / "result.json"


def _read(path: Path) -> bytes:
    """Accept one ordinary bounded file, refusing links even to valid content."""
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
        raise ProtocolError("Expected private file")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        info = os.fstat(stream.fileno())
        if (
            not os.path.samestat(info, before)
            or info.st_nlink != 1
            or not 0 < info.st_size <= MAX_BYTES
        ):
            raise ProtocolError("Invalid job file")
        content = stream.read(info.st_size + 1)
        if len(content) != info.st_size:
            raise ProtocolError("File changed during read")
        return content


def _roundtrip(plan: Plan) -> str:
    """Verify the on-disk project, never a retained pre-save object."""
    if os.path.lexists(OUTPUT) or os.path.lexists(RESULT):
        raise ProtocolError("Occupied job directory")
    import stack

    wm = bpy.ops.wm
    if wm.read_factory_settings(use_empty=True) != {"FINISHED"}:
        raise ProtocolError("Failed to initialize")
    stack.build(plan)
    bpy.context.preferences.filepaths.save_version = 0
    if wm.save_as_mainfile(filepath=str(OUTPUT), compress=False) != {"FINISHED"}:
        raise ProtocolError("Failed to save")
    digest = hashlib.sha256(_read(OUTPUT)).hexdigest()
    if wm.read_factory_settings(use_empty=True) != {"FINISHED"}:
        raise ProtocolError("Failed to clear")
    if wm.open_mainfile(filepath=str(OUTPUT), load_ui=False, use_scripts=False) != {
        "FINISHED"
    }:
        raise ProtocolError("Failed to reopen")
    stack.verify(plan)
    return digest


def main() -> None:
    """Publish a receipt only for verified jobs or explicit editable deviations."""
    args = sys.argv[sys.argv.index("--") + 1 :]
    if len(args) != 1 or not re.fullmatch("[a-f0-9]{64}", args[0]):
        raise ProtocolError("Expected input digest")
    data = _read(Path.cwd() / "plan.json")
    if hashlib.sha256(data).hexdigest() != args[0]:
        raise ProtocolError("Input digest mismatch")
    plan = decode(data)
    output = _roundtrip(plan)

    import distance

    objects = {obj["sculta_id"]: obj for obj in bpy.data.objects if "sculta_id" in obj}
    deviations: list[str] = []
    distances: list[float | None] = []
    for part in plan.parts:
        obj = objects[part.id]
        try:
            error = distance.measure(obj, part, plan.meters)
        except distance.Deviation:
            if not part.modifiers:
                raise
            deviations.append(part.id)
            distances.append(None)
        else:
            if not math.isfinite(error) or error < 0:
                raise ProtocolError("Invalid measured distance")
            distances.append(error)
    receipt = json.dumps(
        {
            "version": ".".join(map(str, bpy.app.version)),
            "input": args[0],
            "output": output,
            "deviations": deviations,
            "distances": distances,
        },
        allow_nan=False,
        separators=(",", ":"),
    ).encode("ascii")
    if len(receipt) > 16 * 1024:
        raise ProtocolError("Receipt too large")
    with RESULT.open("xb") as stream:
        stream.write(receipt)
    print("SCULTA_BLEND", hashlib.sha256(receipt).hexdigest(), flush=True)


if __name__ == "__main__":
    main()
