"""Read-only checks on actual Blender datablocks, independent of display names."""

from collections.abc import Iterable, Iterator
from math import isfinite
from typing import assert_never

import bpy
import contract as c
from bpy.types import Mesh, Object
from contract import ProtocolError
from mathutils import Matrix, Vector
from stack_controls import edges
from stack_layers import layers


def check_expansion(plan: c.Plan) -> None:
    """Bound multiplicative evaluation before the first dependency graph update."""
    total = 0
    for part in plan.parts:
        size = len(part.base.vertices) + len(part.base.faces)
        for op in part.modifiers:
            match op:
                case c.Array() | c.Radial():
                    size *= op.count
                case c.Mirror() | c.Shell():
                    size *= 2
                case c.Subsurf():
                    size *= 4**op.levels
                case c.Revolve():
                    size *= 2 * op.segments
                case c.Bevel():
                    size *= 1 + op.segments
                case c.Boolean():
                    size += len(op.tool.vertices) + len(op.tool.faces)
                case c.Bisect():
                    size += 14
                case c.Deform():
                    continue
                case c.Decimate() | c.Remesh():
                    raise ProtocolError("Unsupported resampling operation")
                case unreachable:
                    assert_never(unreachable)
        total += size
        if total > 1_000_000:
            raise ProtocolError("Modifier expansion exceeds budget")


def check_vector(actual: Iterable[float], expected: Iterable[float]) -> None:
    """RNA stores single-precision floats. Compare after the same rounding."""
    if tuple(actual) != tuple(Vector(expected)):
        raise ProtocolError("Invalid vector parameter")


def check_mesh(data: Mesh, mesh: c.Mesh) -> None:
    if (
        len(data.vertices) != len(mesh.vertices)
        or len(data.polygons) != len(mesh.faces)
        or data.shape_keys
        or data.users != 1
    ):
        raise ProtocolError("Invalid control mesh")
    for vertex, point in zip(data.vertices, mesh.vertices, strict=True):
        check_vector(vertex.co, point)
    for polygon, face in zip(data.polygons, mesh.faces, strict=True):
        if tuple(polygon.vertices) != face:
            raise ProtocolError("Invalid control face")
    if mesh.faces:
        if any(edge.is_loose for edge in data.edges):
            raise ProtocolError("Unexpected loose edge")
    elif tuple(tuple(e.vertices) for e in data.edges) != edges(mesh):
        raise ProtocolError("Invalid profile loop")


def check_pose(obj: Object, pose: c.Transform) -> None:
    if (
        obj.constraints
        or obj.animation_data
        or obj.rotation_mode != "XYZ"
        or obj.parent_type != "OBJECT"
        or obj.matrix_parent_inverse != Matrix.Identity(4)
        or obj.delta_location.length
        or any(obj.delta_rotation_euler)
        or tuple(obj.delta_scale) != (1, 1, 1)
    ):
        raise ProtocolError("Unexpected transform")
    check_vector(obj.location, pose.at)
    check_vector(obj.rotation_euler, pose.rot)
    check_vector(obj.scale, pose.scale)
    if not all(isfinite(v) for row in obj.matrix_world for v in row):
        raise ProtocolError("Invalid world matrix")


def check_helper(obj: Object, owner: c.PartId, role: str) -> None:
    if (
        obj.get("sculta_role") != role
        or obj.get("sculta_owner") != owner
        or "sculta_id" in obj
        or not obj.hide_render
        or obj.hide_viewport
        or obj.name not in bpy.context.view_layer.objects
        or not obj.hide_get()
        or obj.modifiers
        or len(obj.users_collection) != 1
        or not obj.users_collection[0].get("sculta_controls")
    ):
        raise ProtocolError("Invalid private control")


def check_layers(obj: Object, part: c.Part, mesh: c.Mesh) -> Iterator[Object]:
    """Verify order and native settings, including helper references and ownership."""
    expected = tuple(layers(part, mesh))
    if len(obj.modifiers) != len(expected):
        raise ProtocolError("Modifier count mismatch")
    for mod, (name, layer) in zip(obj.modifiers, expected, strict=True):
        if (
            mod.type != layer.kind
            or mod.name != name
            or not mod.show_viewport
            or not mod.show_render
        ):
            raise ProtocolError("Unexpected modifier stack")
        for key, setting in layer.settings.items():
            value = getattr(mod, key)
            match setting:
                case tuple():
                    check_vector(value, setting)
                case float():
                    if value != Vector((setting, 0)).x:
                        raise ProtocolError("Modifier amount mismatch")
                case int() | str() | None:
                    if value != setting:
                        raise ProtocolError("Modifier setting mismatch")
                case unreachable:
                    assert_never(unreachable)
        if layer.helper:
            spec = layer.helper
            tool = getattr(mod, spec.slot)
            if (
                tool is None
                or tool.parent != obj
                or tool.type != ("MESH" if spec.mesh else "EMPTY")
            ):
                raise ProtocolError("Missing modifier reference")
            check_helper(tool, part.id, name)
            check_pose(tool, spec.pose)
            if spec.mesh:
                check_mesh(tool.data, spec.mesh)
            yield tool
