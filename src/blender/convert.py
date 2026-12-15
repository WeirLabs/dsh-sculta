# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
# ─── How to run ───
# Blender's embedded Python only: --background --factory-startup --disable-autoexec
# --python-exit-code 1 --python convert.py in a private job directory.
"""Convert Sculta's static, metre-based GLB and verify the exported mesh count."""

import hashlib
import json
import struct
import sys
from pathlib import Path
from typing import Final

import bpy

SOURCE: Final = Path.cwd() / "input.glb"
TARGET: Final = Path.cwd() / "output.fbx"


class ConversionError(RuntimeError):
    """The selected Blender cannot round-trip this static mesh."""


def finished(result: set[str]) -> None:
    if "FINISHED" not in result:
        raise ConversionError(result)


# Only explicit capability detection creates its own input. Use a real GLB without
# depending on a glTF exporter or on an installed Sculta engine version.
if sys.argv[-1] == "probe":
    triangle = struct.pack("<9f", 0, 0, 0, 1, 0, 0, 0, 1, 0)
    scene = json.dumps({
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}], "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3,
                      "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0]}],
        "bufferViews": [{"buffer": 0, "byteLength": len(triangle)}],
        "buffers": [{"byteLength": len(triangle)}],
    }).encode()
    scene += b" " * (-len(scene) % 4)
    SOURCE.write_bytes(
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(scene) + len(triangle), len(scene), b"JSON")
        + scene + struct.pack("<I4s", len(triangle), b"BIN") + triangle
    )

finished(bpy.ops.wm.read_factory_settings(use_empty=True))
finished(bpy.ops.import_scene.gltf(filepath=str(SOURCE)))
count = sum(obj.type == "MESH" for obj in bpy.context.scene.objects)
if not count:
    raise ConversionError(count)
finished(bpy.ops.export_scene.fbx(
    filepath=str(TARGET), object_types={"MESH"}, bake_anim=False,
    apply_scale_options="FBX_SCALE_UNITS", axis_forward="-Z", axis_up="Y",
    path_mode="STRIP", embed_textures=False,
))
if TARGET.stat().st_size > 32 * 1024 * 1024:
    raise ConversionError(TARGET.stat().st_size)
finished(bpy.ops.wm.read_factory_settings(use_empty=True))
finished(bpy.ops.import_scene.fbx(filepath=str(TARGET), use_anim=False, use_image_search=False))
objects = bpy.context.scene.objects
if len(objects) != count or any(obj.type != "MESH" or not obj.data.polygons for obj in objects):
    raise ConversionError(count)
with TARGET.open("rb") as stream:
    digest = hashlib.file_digest(stream, "sha256").hexdigest()
print("SCULTA_FBX", ".".join(map(str, bpy.app.version)), digest, flush=True)
