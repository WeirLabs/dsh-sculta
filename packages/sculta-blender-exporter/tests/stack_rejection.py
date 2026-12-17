# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
# ─── How to run ───
# blender -b --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 -P tests/stack_rejection.py
"""Blender-side negative controls for structural verification, without geometry fallback."""

import sys
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Final

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))

import contract as c
import stack


def box(size: c.Vec3) -> c.Mesh:
    x, y, z = (v / 2 for v in size)
    return c.Mesh(
        tuple((i, j, k) for k in (-z, z) for i, j in ((-x, -y), (x, -y), (x, y), (-x, y))),
        ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)),
    )


BASE: Final = box((4, 2, 1))
PART: Final = c.Part(
    c.PartId("1" * 24),
    "plate",
    ("left", "shared"),
    (1, 0, 0, 1),
    BASE,
    BASE,
    (c.Boolean(c.Op.CUT, box((1, 1, 2))), c.Array(c.Op.ARRAY, 3, (5, 0, 0))),
    (c.Transform((1, 2, 3), (0, 0, 90), (1, 2, 1)), c.Transform((10, 0, 0), (0, 90, 0), (2, 1, 3))),
)
PLAN: Final = c.Plan(
    "0" * 64,
    "0.4.7",
    c.Unit.MM,
    (
        PART,
        replace(PART, id=c.PartId("2" * 24), groups=("right", "shared")),
        replace(PART, id=c.PartId("3" * 24), name="base", groups=(), modifiers=(), transforms=()),
        replace(
            PART,
            id=c.PartId("4" * 24),
            name="baked",
            groups=(),
            modifiers=(),
            transforms=(),
            loss=c.Loss("remesh", 1, 1, "unsupported"),
        ),
    ),
)


def apply_cut(obj: bpy.types.Object) -> None:
    bpy.context.view_layer.objects.active = obj
    assert bpy.ops.object.modifier_apply(modifier=obj.modifiers[0].name) == {"FINISHED"}


def test_rejects_altered_project(file: Path, alter: Callable[[bpy.types.Object], None]) -> None:
    bpy.ops.wm.open_mainfile(filepath=str(file), load_ui=False, use_scripts=False)
    alter(bpy.data.objects["plate"])
    try:
        stack.verify(PLAN)
    except c.ProtocolError:
        return
    raise AssertionError(alter)


def test_nested_transform() -> None:
    plate = bpy.data.objects["plate"]
    tool = plate.modifiers[0].object
    # Point (1,0,0) → (1,3,3) → (19,3,-2) before converting mm to m.
    point = Vector((1, 0, 0))
    target = Vector((0.019, 0.003, -0.002))
    for obj in (plate, tool):
        assert (obj.matrix_world @ point - target).length < 1e-8


def test_expansion_rejected() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    huge = replace(PART, modifiers=(c.Array(c.Op.ARRAY, 256, (5, 0, 0)),) * 3)
    try:
        stack.build(replace(PLAN, parts=(huge,)))
    except c.ProtocolError:
        return
    raise AssertionError("Expected rejection before dependency graph evaluation")


def main() -> None:
    cases: tuple[Callable[[bpy.types.Object], None], ...] = (
        lambda obj: bpy.data.objects.remove(obj, do_unlink=True),
        lambda obj: bpy.context.scene.collection.objects.link(obj.copy()),
        lambda obj: setattr(obj.modifiers[0], "object", None),
        lambda obj: setattr(
            obj.modifiers[0], "object", bpy.data.objects["plate.001"].modifiers[0].object
        ),
        lambda obj: setattr(obj.modifiers[0], "show_viewport", False),
        lambda obj: setattr(obj.modifiers[0], "show_render", False),
        lambda obj: setattr(obj.modifiers[0].object, "hide_render", False),
        lambda obj: obj.modifiers[0].object.hide_set(False),
        lambda obj: setattr(obj.modifiers[1], "count", 4),
        lambda obj: obj.modifiers.move(1, 0),
        lambda obj: setattr(obj.data.vertices[0].co, "x", -4),
        lambda obj: setattr(obj.modifiers[0].object.data.vertices[0].co, "z", -3),
        lambda obj: setattr(obj, "parent", None),
        lambda obj: setattr(obj.parent.scale, "y", 2),
        lambda obj: obj.users_collection[0].__setitem__("sculta_group", "other"),
        lambda obj: obj.__setitem__("sculta_state", "baked"),
        lambda obj: bpy.data.objects["baked"].__delitem__("sculta_reason"),
        apply_cut,
    )
    with TemporaryDirectory() as home:
        file = Path(home) / "model.blend"
        bpy.ops.wm.read_factory_settings(use_empty=True)
        stack.build(PLAN)
        stack.verify(PLAN)
        bpy.ops.wm.save_as_mainfile(filepath=str(file))
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.wm.open_mainfile(filepath=str(file), load_ui=False, use_scripts=False)
        stack.verify(PLAN)
        test_nested_transform()
        for alter in cases:
            test_rejects_altered_project(file, alter)
    test_expansion_rejected()
    print(f"stack: {len(cases)} rejected mutations, transforms and amplification bound passed")


if __name__ == "__main__":
    main()
