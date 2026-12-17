# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
# ─── How to run ───
# BLENDER_BIN=/absolute/blender uv run tests/distance.py -q -s
"""Run inside Blender with its own scene and a plan produced by sculta-3d."""

import sys
from dataclasses import replace
from math import isclose, pi
from pathlib import Path
from typing import Final

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))

import stack
from contract import Mesh, Part, ProtocolError
from contract_decode import decode
from distance import Deviation, measure

PLAN: Final = decode(Path("plan.json").read_bytes())
METER: Final = PLAN.meters


def specimen(mesh: Mesh) -> bpy.types.Object:
    data = bpy.data.meshes.new("Contrast")
    data.from_pydata(mesh.vertices, [], mesh.faces)
    obj = bpy.data.objects.new("Contrast", data)
    bpy.context.scene.collection.objects.link(obj)
    obj.scale = (METER,) * 3
    return obj


def reject(
    obj: bpy.types.Object,
    part: Part,
    expected: type[Deviation] | type[ProtocolError] = Deviation,
) -> None:
    try:
        measure(obj, part, METER)
    except expected:
        return
    raise AssertionError((part.name, expected))


def check_hole(part: Part) -> None:
    plate = bpy.data.objects[part.name]
    (boolean,) = plate.modifiers
    cutter = boolean.object
    assert cutter.location.x == 6 and cutter.location.y == -1
    # Keep outer dimensions, material volume and topology unchanged. Second
    # shift is below the global threshold and above the hole-centre limit.
    for offset in (1, 0.000045):
        cutter.location.x = 6 + offset
        reject(plate, part)
    cutter.location.x = 6
    cutter.scale.xy = (1.000015, 1.000015)
    reject(plate, part)


def check_topology(part: Part) -> None:
    mesh = part.reference
    vertices = tuple(mesh.vertices[i] for f in mesh.faces for i in f)
    triangles = tuple((i, i + 1, i + 2) for i in range(0, len(vertices), 3))
    split = Mesh(vertices, triangles)
    # GLB uses index splits at hard edges. The same split on the *result* is
    # disconnected geometry, not the closed Blender control mesh we promised.
    obj = bpy.data.objects[part.name]
    assert measure(obj, replace(part, reference=split), METER) < 1e-5 * METER
    reject(specimen(split), part)
    reject(specimen(replace(mesh, faces=mesh.faces[:-1])), part)
    reject(specimen(replace(mesh, faces=mesh.faces + mesh.faces)), part)
    reject(specimen(replace(mesh, faces=tuple(f[::-1] for f in mesh.faces))), part)
    obj.rotation_euler.x = pi / 2
    reject(obj, part)
    obj.rotation_euler.x = 0
    obj.scale *= METER
    reject(obj, part)


def check_wall(part: Part) -> None:
    mesh = part.reference
    # Keep volume, extents and connectivity. Change wall thickness by 2e-6
    # on opposite sides, in opposite directions; local tolerance is 1e-6.
    vertices = tuple(
        (x + 2e-6 if abs(x) < 1.95 else x, y, z) for x, y, z in mesh.vertices
    )
    reject(specimen(replace(mesh, vertices=vertices)), part)


def check_open_bottom(part: Part) -> None:
    mesh = part.reference
    vertices = tuple(
        (x, y, z + 2e-6 if -0.45 < z < -0.35 else z) for x, y, z in mesh.vertices
    )
    reject(specimen(replace(mesh, vertices=vertices)), part)
    # Narrow cavities: the widest transverse interval can be inside a side wall.
    narrow = tuple(
        (x * 0.1 if abs(x) < 1.95 else x, y * 0.1 if abs(y) < 0.95 else y, z)
        for x, y, z in mesh.vertices
    )
    small = replace(mesh, vertices=narrow)
    shifted = tuple((x, y, z + 2e-6 if -0.45 < z < -0.35 else z) for x, y, z in narrow)
    reject(specimen(replace(mesh, vertices=shifted)), replace(part, reference=small))


def check_triangulation(part: Part) -> None:
    cube = bpy.data.objects[part.name]
    cube.modifiers[-1].show_viewport = False
    reject(cube, part)
    # Identical open boundary and vertices, but a different diagonal on a
    # non-planar quad changes only interior samples. No volume to compare.
    reference = Mesh(
        ((0, 0, 0), (1, 0, 0), (1, 1, 1), (0, 1, 0)), ((0, 1, 2), (2, 3, 0))
    )
    flipped = replace(reference, faces=((0, 1, 3), (1, 2, 3)))
    reject(specimen(flipped), replace(part, reference=reference))


def check_both_directions(part: Part) -> None:
    # A small notch in an open patch changes neither the box nor topology.
    # All square samples miss the notch; only the reverse query observes it.
    square = Mesh(((0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)), ((0, 1, 2), (2, 3, 0)))
    trimmed = Mesh(
        (*square.vertices, (0.12, 0, 0), (0.15, 0.08, 0), (0.18, 0, 0)),
        ((0, 4, 5), (0, 5, 3), (5, 2, 3), (5, 1, 2), (5, 6, 1)),
    )
    reject(specimen(square), replace(part, reference=trimmed))
    reject(specimen(trimmed), replace(part, reference=square))


def check_limits(part: Part) -> None:
    ref = part.reference
    obj = specimen(ref)
    reject(
        obj,
        replace(part, reference=replace(ref, faces=ref.faces * 5000)),
        ProtocolError,
    )
    reject(
        obj, replace(part, reference=replace(ref, faces=((0, 1, 9999),))), ProtocolError
    )
    reject(specimen(Mesh((), ())), part, ProtocolError)
    obj.modifiers.new("Oversize", "ARRAY").count = 5000
    reject(obj, part, ProtocolError)


def run() -> None:
    wm = bpy.ops.wm
    wm.read_factory_settings(use_empty=True)
    stack.build(PLAN)
    path = str(Path("model.blend").resolve())
    wm.save_as_mainfile(filepath=path)
    wm.read_factory_settings(use_empty=True)
    wm.open_mainfile(filepath=path, load_ui=False, use_scripts=False)
    stack.verify(PLAN)
    parts = {p.name: p for p in PLAN.parts}
    errors = {p.name: measure(bpy.data.objects[p.name], p, METER) for p in PLAN.parts}
    assert max(errors.values()) < 1e-5 * METER, errors
    dims = bpy.data.objects["block"].dimensions
    unit_scale = {
        "m": 1,
        "cm": 0.01,
        "mm": 0.001,
        "um": 1e-6,
        "in": 0.0254,
        "ft": 0.3048,
    }[PLAN.unit]
    assert all(
        isclose(x, d * unit_scale, rel_tol=1e-6)
        for x, d in zip(dims, (40, 30, 5), strict=True)
    )
    if PLAN.unit.value == "mm":
        check_hole(parts["plate"])
        check_topology(parts["block"])
        check_triangulation(parts["sub"])
        check_both_directions(parts["block"])
        check_wall(parts["sealed"])
        check_open_bottom(parts["tray"])
        check_limits(parts["block"])
    print("geometry:", bpy.app.version_string, PLAN.unit, errors)


run()
