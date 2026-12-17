# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
# ─── How to run ───
# blender -b --factory-startup --disable-autoexec --offline-mode portable.blend --python-exit-code 1 -P edit-matrix.py
"""Exercise the reopened matrix in memory, without importing exporter code."""

from __future__ import annotations

import json
from collections import defaultdict
from itertools import product
from math import cos, isclose, pi, sin, tau
from typing import Final

import bpy
from bpy.types import Object
from mathutils import Matrix, Vector

VOLUMES: Final = defaultdict[str, list[float]](list)
PLATE: Final = 2.88785548


def part(name: str) -> Object:
    (obj,) = (o for o in bpy.context.scene.objects if o.visible_get() and o.get("sculta_name") == name)
    assert not obj.hide_render and all(m.show_viewport and m.show_render for m in obj.modifiers), name
    return obj


def measure(obj: Object, expected: float | None = None) -> list[Vector]:
    """Read signed volume and vertices after a fresh dependency graph evaluation."""
    current = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = current.data
    points = [current.matrix_world @ v.co for v in mesh.vertices]
    volume = 0.0
    for tri in mesh.loop_triangles:
        a, b, c = (points[i] for i in tri.vertices)
        volume += a.dot(b.cross(c)) / 6
    VOLUMES[obj["sculta_name"]].append(round(volume, 7))
    if expected is not None:
        assert isclose(volume, expected, rel_tol=1e-4), (obj.name, volume, expected)
    return points


def drilled(obj: Object, x: float, y: float = 0) -> bool:
    """Cast against this part only: independent test pieces share the origin."""
    current = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    origin = current.matrix_world.inverted() @ Vector((x, y, 3))
    return not current.ray_cast(origin, (0, 0, -1))[0]


def move(tool: Object, x: float, y: float = 0) -> None:
    tool.matrix_world = Matrix.Translation((x, y, 0)) @ tool.matrix_world


def test_drill(name: str, height: int) -> None:
    obj = part(name)
    (cut,) = (m for m in obj.modifiers if m.type == "BOOLEAN")
    tool = cut.object
    assert tool.hide_render and not tool.visible_get() and tool.users_collection
    assert len(obj.data.vertices) == 8 and len(obj.data.polygons) == 6
    assert isclose(tool.dimensions.z, height, abs_tol=1e-5)
    measure(obj, PLATE)
    assert drilled(obj, 0) and not drilled(obj, 1)
    move(tool, 1)
    measure(obj, PLATE)
    assert not drilled(obj, 0) and drilled(obj, 1)
    cut.show_viewport = False
    measure(obj, 3.2)
    assert not drilled(obj, 1)
    cut.show_viewport = True
    measure(obj, PLATE)
    assert drilled(obj, 1)


def test_twins() -> None:
    obj = part("twins")
    cuts = [m for m in obj.modifiers if m.type == "BOOLEAN"]
    assert len(cuts) == 2 and cuts[0].object != cuts[1].object
    bore = (3.2 - PLATE) / 4
    for cut in cuts:
        measure(obj, 3.2 - 2 * bore)
        assert drilled(obj, -1) and drilled(obj, 1)
        move(cut.object, 0, 0.5)
        measure(obj, 3.2 - 2 * bore)
        assert sorted((drilled(obj, x), drilled(obj, x, 0.5)) for x in (-1, 1)) == [(False, True), (True, False)]
        cut.show_viewport = False
        measure(obj, 3.2 - bore)
        cut.show_viewport = True
        move(cut.object, 0, -0.5)


def test_overlap(name: str, volume: float, delta: float) -> None:
    obj = part(name)
    (boolean,) = (m for m in obj.modifiers if m.type == "BOOLEAN")
    measure(obj, volume)
    move(boolean.object, 0.5)
    measure(obj, volume + delta)
    boolean.object.scale.y *= 0.5
    measure(obj, (volume + delta + (8 if volume > 8 else 0)) / 2)
    boolean.show_viewport = False
    measure(obj, 8)


def test_row(name: str) -> None:
    obj = part(name)
    cut, array = (m for m in obj.modifiers if m.type in {"BOOLEAN", "ARRAY"})
    assert cut.type == "BOOLEAN" and array.type == "ARRAY"
    for count, step in [(3, 5), (4, 5), (4, 6)]:
        if count == 4:
            array.count = count
        if step == 6:
            array.constant_offset_displace.x = step
        xs = [v.x for v in measure(obj, PLATE * count)]
        assert isclose(max(xs) - min(xs), 4 + (count - 1) * step, abs_tol=1e-5)
        for i in range(count):
            assert drilled(obj, i * step) and not drilled(obj, i * step + 1)
    cut.show_viewport = False
    measure(obj, 12.8)
    assert all(not drilled(obj, 6 * i) for i in range(4))
    cut.show_viewport = True
    array.show_viewport = False
    measure(obj, PLATE)
    assert drilled(obj, 0)


def test_radial(name: str) -> None:
    obj = part(name)
    (array,) = (m for m in obj.modifiers if m.type == "ARRAY")
    pivot = array.offset_object
    assert pivot.hide_render and not pivot.visible_get()
    for angle in (pi / 2, pi / 3):
        if angle == pi / 3:
            pivot.rotation_euler.z = angle
        points = measure(obj, 8)
        assert len(points) == 32
        for n in range(4):
            rot = Matrix.Rotation(n * angle, 3, "Z")
            for corner in product((2.5, 3.5), (-1, 1), (-0.5, 0.5)):
                assert min((p - rot @ Vector(corner)).length for p in points) < 1e-5


def test_mirror(axis: int) -> None:
    obj = part("m" + "xyz"[axis])
    (mirror,) = (m for m in obj.modifiers if m.type == "MIRROR")
    both = measure(obj, 12)
    mirror.show_viewport = False
    one = measure(obj, 6)
    assert len(both) == 16 and len(one) == 8 and min(p[axis] for p in one) > 0
    for point in one:
        point[axis] *= -1
        assert min((p - point).length for p in both) < 1e-5


def test_bevel(name: str, volume: float) -> None:
    obj = part(name)
    (bevel,) = (m for m in obj.modifiers if m.type == "BEVEL")
    vertical = name in {"upright", "rounded"}
    for w in (0.2 if name == "rounded" else 0.1, 0.15):
        if w == 0.15:
            bevel.width = w
        points = measure(obj, volume if w != 0.15 else None)
        profile = {(round(abs(v.x), 5), round(abs(v.y), 5), round(v.z, 5)) for v in points}
        if vertical:
            assert len(points) == (32 if name == "rounded" else 16)
            for z in (-0.5, 0.5):
                assert {(2, 1-w, z), (2-w, 1, z)} <= profile
        else:
            expected = set()
            for sign, rim in ((1, "upper"), (-1, "lower")):
                z = sign * 0.5
                side = sign * (0.5 - w)
                if name == "every":
                    expected.update([(2-w, 1, side), (2, 1-w, side), (2-w, 1-w, z)])
                elif name == rim:
                    expected.update([(2, 1, side), (2-w, 1-w, z)])
                else:
                    expected.add((2, 1, z))
            assert profile == expected, (name, profile, expected)
    bevel.segments = 2
    assert len(measure(obj)) != len(points)
    bevel.show_viewport = False
    assert len(measure(obj, 8)) == 8


def test_wall(name: str, opened: bool) -> None:
    obj = part(name)
    (solid,) = (m for m in obj.modifiers if m.type == "SOLIDIFY")
    assert len(obj.data.vertices) == 8
    for w in (0.1, 0.2):
        if w == 0.2:
            solid.thickness *= 2
        roof = 0.5 if opened else 0.5 - w
        volume = 8 - (4 - 2*w) * (2 - 2*w) * (roof + 0.5 - w)
        points = measure(obj, volume)
        for corner in [(2, 1, -0.5), (2, 1, 0.5), (2-w, 1-w, w-0.5), (2-w, 1-w, roof)]:
            assert min((p - Vector(corner)).length for p in points) < 1e-5
        current = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        hit = current.ray_cast((0, 0, 2), (0, 0, -1))[1]
        assert isclose(hit.z, w-0.5 if opened else 0.5, abs_tol=1e-5)


def test_subdivision() -> None:
    obj = part("smoothbox")
    (sub,) = (m for m in obj.modifiers if m.type == "SUBSURF")
    assert len(obj.data.vertices) == 8 and len(obj.data.polygons) == 6
    assert len(measure(obj, 5 / 12)) == 26
    sub.levels = 2
    assert len(measure(obj)) == 98
    sub.show_viewport = False
    assert len(measure(obj, 1)) == 8


def test_ring() -> None:
    obj = part("ring")
    (screw,) = (m for m in obj.modifiers if m.type == "SCREW")
    assert len(obj.data.vertices) == len(obj.data.edges) == 4 and not obj.data.polygons
    for steps, radius in ((32, 2), (16, 2), (16, 2.5)):
        if steps == 16:
            screw.steps = steps
        if radius > 2:
            for v in obj.data.vertices:
                if v.co.xy.length > 1.5:
                    v.co.x *= 1.25
                    v.co.y *= 1.25
            obj.data.update()
        points = measure(obj, (radius**2 - 1) * steps * sin(tau / steps) / 2)
        assert len(points) == steps * 4 and drilled(obj, 0) and not drilled(obj, 1.5)
        for i, r, z in product(range(steps), (1, radius), (0, 1)):
            a = tau * i / steps
            target = Vector((r * cos(a), r * sin(a), z))
            assert min((p-target).length for p in points) < 1e-5


assert bpy.data.filepath and not bpy.data.libraries
assert len([o for o in bpy.context.scene.objects if o.type == "MESH" and o.visible_get()]) == 24
part("boss")
test_drill("flange", 1)
test_drill("tall", 2)
test_twins()
test_overlap("joined", 9, 0.5)
test_overlap("common", 1, -0.5)
for name in ("linear", "row"):
    test_row(name)
for name in ("spokes", "wheel"):
    test_radial(name)
for axis in range(3):
    test_mirror(axis)
for name, volume in (("upright", 7.98), ("rounded", 7.96), ("upper", 7.94133333), ("lower", 7.94133333), ("every", 7.86533333)):
    test_bevel(name, volume)
for name in ("tray", "openwall", "sealed", "wall"):
    test_wall(name, name in {"tray", "openwall"})
test_subdivision()
test_ring()
print("MATRIX=" + json.dumps({"blender": bpy.app.version_string, "volumes": VOLUMES}))
