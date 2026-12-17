# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
# ─── How to run ───
# python3 tests/stack_extensions.py | node dist/cli.js export - --blender "$BLENDER_BIN" --out extra.blend
# "$BLENDER_BIN" -b --factory-startup --disable-autoexec --offline-mode extra.blend --python-exit-code 1 -P tests/stack_extensions.py
"""Emit a Pipe fixture, or test its portable project with Blender alone."""

import sys
from math import isclose


def source() -> None:
    print('units("m")')
    for axis in "xyz":
        for op, amount in (("twist", "angle=10"), ("bend", "angle=10"), ("taper", "factor=0.2")):
            print(f'{op}{axis}=box(4,2,1)|deform("{op}",axis={axis},{amount},subdivs=1)')
    print("half=box(4,2,1)|bisect((0,0,1),0.2)")
    print("other=box(4,2,1)|bisect((0,0,1),0.2,true)")
    print("sharpbox=box(4,2,1)|bevel(sharp,0.1,segs=1)")
    print("outer=box(4,2,1)|bevel(outer_rim,0.1,segs=1)")
    print("high=box(4,2,1)|subsurf(1,crease=true)")


def measure(name: str, expected: float) -> int:
    current = bpy.data.objects[name].evaluated_get(bpy.context.evaluated_depsgraph_get())
    points = [current.matrix_world @ p.co for p in current.data.vertices]
    volume = (
        sum(
            points[i].dot(points[j].cross(points[k]))
            for i, j, k in (tri.vertices for tri in current.data.loop_triangles)
        )
        / 6
    )
    assert isclose(volume, expected, rel_tol=1e-4), (name, volume, expected)
    return len(points)


def test_deformation(name: str, initial: float, edited: float) -> None:
    (modifier,) = bpy.data.objects[name].modifiers
    assert modifier.type == "SIMPLE_DEFORM" and modifier.origin.hide_get()
    measure(name, initial)
    if name.startswith("taper"):
        modifier.factor *= 0.5
    else:
        modifier.angle *= 0.5
    measure(name, edited)


def test_plane(name: str, initial: float, edited: float) -> None:
    (modifier,) = bpy.data.objects[name].modifiers
    assert modifier.type == "BOOLEAN" and modifier.object.hide_get()
    measure(name, initial)
    modifier.object.location.z += 0.1
    measure(name, edited)


def test_bevel(name: str, initial: float, edited: float) -> None:
    (modifier,) = bpy.data.objects[name].modifiers
    measure(name, initial)
    modifier.width *= 2
    measure(name, edited)


def test_crease() -> None:
    (modifier,) = bpy.data.objects["high"].modifiers
    assert measure("high", 8) == 26
    modifier.levels = 2
    assert measure("high", 8) == 98


if "bpy" in sys.modules:
    import bpy

    # Volumes from sculta-3d 0.4.7 strict inspection, both before and after edits.
    for axis, before, after in zip(
        "xyz", (8.10606, 8.13511, 7.84459), (8.05562, 8.07016, 7.92476), strict=True
    ):
        test_deformation("twist" + axis, before, after)
        test_deformation("bend" + axis, 7.98985, 7.99746)
        test_deformation("taper" + axis, 9.70667, 8.82667)
    test_plane("half", 5.6, 6.4)
    test_plane("other", 2.4, 1.6)
    test_bevel("sharpbox", 7.86533, 7.48267)
    test_bevel("outer", 7.88267, 7.54133)
    test_crease()
    print("stack: 14 extended edits passed")
else:
    source()
