# /// script
# requires-python = ">=3.11"
# dependencies = ["pytest"]
# ///
# ─── How to run ───
# BLENDER_BIN=/absolute/blender uv run tests/protocol.py
"""Protocol negatives and an optional direct real Blender round trip."""

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Final

import pytest

BLENDER: Final = os.environ.get("BLENDER_BIN")
SCRIPTS: Final = Path(__file__).resolve().parents[1] / "blender"
sys.path.insert(0, str(SCRIPTS))
sys.dont_write_bytecode = True

from contract import Op, ProtocolError
from contract_decode import Json, decode

MESH: Final = {
    "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
    "faces": [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]],
}
ORIGIN: Final = {"step": 2, "line": 3, "op": "box"}
LOSS: Final = {**ORIGIN, "reason": "unsupported"}
PART: Final = {
    "name": "a'); open('executed','w'); #",
    "groups": ["组"],
    "id": "e" * 24,
    "color": [0.5, 0.2, 0.1, 1],
    "base": MESH,
    "reference": MESH,
    "modifiers": [],
    "transforms": [],
    "origin": ORIGIN,
}
PLAN: Final = {
    "schemaVersion": 1,
    "fingerprint": "1" * 64,
    "unit": "mm",
    "engineVersion": "0.4.7",
    "parts": [PART],
}


def test_all_modifier_variants() -> None:
    modifiers = [
        *({"op": op, "tool": MESH} for op in ("cut", "add", "intersect")),
        {"op": "array", "step": [1, 0, 0], "count": 3},
        {"op": "radial", "axis": "y", "count": 4, "radius": 0.2},
        {"op": "mirror", "axis": "z"},
        {"op": "bevel", "edges": "vertical", "segments": 3, "width": 0.1},
        *(
            {"op": op, "thickness": 1, "openTop": True, "offset": -1}
            for op in ("shell", "solidify")
        ),
        {"op": "subsurf", "levels": 3, "crease": True},
        {"op": "revolve", "segments": 32},
        *({"op": op, "axis": "x", "amount": 0} for op in ("twist", "bend", "taper")),
        {"op": "bisect", "inner": False, "normal": [1, 0, 0], "offset": -2},
        {"op": "decimate", "ratio": 0.5},
        {"op": "remesh", "voxel": 5},
    ]
    data = json.dumps({**PLAN, "parts": [{**PART, "modifiers": modifiers}]}).encode()
    part = decode(data).parts[0]
    assert tuple(mod.op for mod in part.modifiers) == tuple(Op)
    assert part.state == "editable"


@pytest.mark.parametrize(
    ("unit", "meters"),
    [
        ("m", 1),
        ("cm", 0.01),
        ("mm", 0.001),
        ("um", 1e-6),
        ("in", 0.0254),
        ("ft", 0.3048),
    ],
)
def test_physical_scale(unit: str, meters: float) -> None:
    data = json.dumps({**PLAN, "unit": unit}).encode()
    assert decode(data).meters == meters


@pytest.mark.parametrize(
    "change",
    [
        {"path": "file:///tmp/file"},
        {"name": "\0"},
        {"name": "😀" * 65},
        {"origin": {**ORIGIN, "step": True}},
        {"origin": {**ORIGIN, "env": {}}},
        {"base": {**MESH, "faces": [[0, 1, 4]]}},
        {"base": {**MESH, "faces": [[0, 1, 1]]}},
        {"base": {**MESH, "faces": []}},
        {"color": [0, 0, 0, float("nan")]},
        {"reference": {**MESH, "uri": "https://invalid"}},
        {"groups": ["a"] * 33},
        {"modifiers": [{"op": "script"}]},
        {"modifiers": [{"op": "cut", "tool": PART["id"]}]},
        {"modifiers": [{"op": "array", "step": [0, 0, 0], "count": 257}]},
        {"modifiers": [{"op": "subsurf", "levels": 1, "crease": 1}]},
        {"modifiers": [{"op": "mirror", "axis": "x", "exec": "secret"}]},
        {"loss": LOSS, "base": {**MESH, "faces": [[0, 1, 2]]}},
        {"loss": LOSS, "modifiers": [{"op": "mirror", "axis": "x"}]},
        {
            "loss": LOSS,
            "transforms": [{"at": [0] * 3, "rot": [0] * 3, "scale": [1] * 3}],
        },
    ],
)
def test_rejects_invalid_part(change: dict[str, Json]) -> None:
    data = json.dumps({**PLAN, "parts": [{**PART, **change}]}).encode()
    with pytest.raises(ProtocolError):
        decode(data)


@pytest.mark.parametrize(
    "data",
    [
        b'{"schemaVersion":1,' + json.dumps(PLAN).encode()[1:],
        json.dumps({**PLAN, "parts": [PART, PART]}).encode(),
        json.dumps({**PLAN, "environment": {}}).encode(),
        json.dumps({**PLAN, "schemaVersion": True}).encode(),
        json.dumps({**PLAN, "unit": "km"}).encode(),
        b"[" * 2048 + b"]" * 2048,
    ],
)
def test_rejects_invalid_document(data: bytes) -> None:
    with pytest.raises(ProtocolError):
        decode(data)


def run_blender(directory: Path, digest: str) -> subprocess.CompletedProcess[str]:
    if not BLENDER:
        pytest.skip("Set BLENDER_BIN for Blender integration")
    return subprocess.run(
        [
            BLENDER,
            "-b",
            "--factory-startup",
            "--disable-autoexec",
            "--offline-mode",
            "--python-exit-code",
            "1",
            "--python",
            str(SCRIPTS / "main.py"),
            "--",
            digest,
        ],
        cwd=directory,
        env={
            key: str(directory) for key in ("HOME", "TMPDIR", "BLENDER_USER_RESOURCES")
        },
        timeout=60,
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.parametrize(
    "case", ["digest", "symlink", "hardlink", "oversize", "occupied", "invalid"]
)
def test_refuses_invalid_job(tmp_path: Path, case: str) -> None:
    data = json.dumps(
        {**PLAN, "script": "secret"} if case == "invalid" else PLAN
    ).encode()
    if case == "oversize":
        data = data.ljust(32 * 1024 * 1024 + 1)
    source = tmp_path / "original"
    source.write_bytes(data)
    plan = tmp_path / "plan.json"
    if case not in ("symlink", "hardlink"):
        plan.write_bytes(data)
    if case == "symlink":
        plan.symlink_to(source)
    if case == "hardlink":
        plan.hardlink_to(source)
    if case == "occupied":
        (tmp_path / "output.blend").symlink_to(source)
    digest = "0" * 64 if case == "digest" else hashlib.sha256(data).hexdigest()
    result = run_blender(tmp_path, digest)
    assert result.returncode == 1
    assert "ProtocolError" in result.stdout + result.stderr
    assert "SCULTA_BLEND " not in result.stdout
    assert not (tmp_path / "result.json").exists()
    assert source.read_bytes() == data


def test_receipt_binds_verified_bytes(tmp_path: Path) -> None:
    data = json.dumps(PLAN).encode()
    digest = hashlib.sha256(data).hexdigest()
    (tmp_path / "plan.json").write_bytes(data)
    (tmp_path / "stack.py").write_text("raise SystemExit(2)")
    result = run_blender(tmp_path, digest)
    assert result.returncode == 0, result.stdout + result.stderr
    output = (tmp_path / "output.blend").read_bytes()
    receipt = (tmp_path / "result.json").read_bytes()
    assert output.startswith(b"BLENDER")
    assert (
        f"SCULTA_BLEND {hashlib.sha256(receipt).hexdigest()}"
        in result.stdout.splitlines()
    )
    payload = json.loads(receipt)
    assert f"Blender {payload.pop('version')}" in result.stdout
    assert payload == {
        "input": digest,
        "output": hashlib.sha256(output).hexdigest(),
        "deviations": [],
        "distances": [pytest.approx(0, abs=1e-8)],
    }
    assert not (tmp_path / "executed").exists()


def test_reports_only_editable_deviations(tmp_path: Path) -> None:
    editable = {
        **PART,
        "id": "b" * 24,
        "name": "pair",
        "modifiers": [{"op": "array", "step": [5, 0, 0], "count": 2}],
    }
    data = json.dumps({**PLAN, "parts": [editable, {**PART, "loss": LOSS}]}).encode()
    (tmp_path / "plan.json").write_bytes(data)
    result = run_blender(tmp_path, hashlib.sha256(data).hexdigest())
    assert result.returncode == 0, result.stdout + result.stderr
    receipt = json.loads((tmp_path / "result.json").read_bytes())
    assert receipt["deviations"] == [editable["id"]]
    assert receipt["distances"] == [None, pytest.approx(0, abs=1e-8)]


def test_fails_on_base_deviation(tmp_path: Path) -> None:
    shifted = {**MESH, "vertices": [[x + 2, y, z] for x, y, z in MESH["vertices"]]}
    data = json.dumps({**PLAN, "parts": [{**PART, "base": shifted}]}).encode()
    (tmp_path / "plan.json").write_bytes(data)
    result = run_blender(tmp_path, hashlib.sha256(data).hexdigest())
    assert result.returncode == 1
    assert "Deviation" in result.stderr
    assert "SCULTA_BLEND " not in result.stdout
    assert not (tmp_path / "result.json").exists()


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-p", "no:cacheprovider", *sys.argv[1:]]))
