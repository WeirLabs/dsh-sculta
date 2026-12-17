"""Build an editable Blender project from a decoded plan and verify it on disk."""

import json
from collections.abc import Iterator
from math import isfinite, radians
from typing import assert_never

import bpy
import contract as c
import stack_checks as checks
from bpy.types import Collection, Mesh, Object
from contract import Plan, ProtocolError
from stack_controls import ZERO, controls, edges, weights
from stack_layers import layers


def _groups(root: Collection, path: tuple[str, ...], *, create: bool) -> Collection:
    current = root
    for name in path:
        children = [child for child in current.children if child.get("sculta_group") == name]
        if not children and create:
            group = bpy.data.collections.new(name)
            group["sculta_group"] = name
            current.children.link(group)
            current = group
        elif len(children) == 1 and not children[0].hide_render:
            current = children[0]
        else:
            raise ProtocolError("Group path mismatch")
    return current


def _mesh(name: str, mesh: c.Mesh) -> Mesh:
    data = bpy.data.meshes.new(name)
    data.from_pydata(mesh.vertices, edges(mesh), mesh.faces)
    if data.validate():
        raise ProtocolError("Invalid control mesh")
    return data


def _attributes(part: c.Part, mesh: c.Mesh, data: Mesh) -> Iterator[tuple[str, list[float]]]:
    """Index weights by vertex pairs rather than generated edge indices."""
    for op in part.modifiers:
        match op:
            case c.Bevel():
                selected = set(weights(mesh, op.edges))
                if not selected:
                    raise ProtocolError("Missing bevel selection")
                yield (
                    "bevel_weight_edge",
                    [float(tuple(sorted(edge.vertices)) in selected) for edge in data.edges],
                )
            case c.Subsurf():
                if op.crease:
                    yield "crease_edge", [1.0] * len(data.edges)
            case c.Boolean() | c.Array() | c.Mirror() | c.Radial() | c.Shell():
                continue
            case c.Revolve() | c.Deform() | c.Bisect() | c.Decimate() | c.Remesh():
                continue
            case unreachable:
                assert_never(unreachable)


def _frames(part: c.Part, meters: float) -> Iterator[c.Transform]:
    """Outer to inner. Avoid decomposing shear from composed non-uniform scales."""
    transforms = tuple(reversed(part.transforms)) or (c.Transform(ZERO, ZERO, (1, 1, 1)),)
    for i, pose in enumerate(transforms):
        factor = 1.0 if i else meters
        x, y, z = pose.at
        a, b, d = map(radians, pose.rot)
        sx, sy, sz = pose.scale
        yield c.Transform(
            (x * factor, y * factor, z * factor), (a, b, d), (sx * factor, sy * factor, sz * factor)
        )


def _pose(obj: Object, parent: Object | None, pose: c.Transform) -> None:
    obj.parent = parent
    obj.location, obj.rotation_euler, obj.scale = pose.at, pose.rot, pose.scale


def _metadata(plan: Plan) -> Iterator[tuple[str, str]]:
    yield "sculta_engine_version", plan.engine_version
    yield "sculta_blender_version", ".".join(map(str, bpy.app.version))
    yield "sculta_unit", plan.unit.value
    yield "sculta_fingerprint", plan.fingerprint


def _identity(part: c.Part) -> Iterator[tuple[str, str]]:
    yield "sculta_id", part.id
    yield "sculta_name", part.name
    yield "sculta_state", part.state
    yield "sculta_operations", json.dumps([op.op for op in part.modifiers], separators=(",", ":"))
    if part.loss:
        yield "sculta_reason", part.loss.reason


def build(plan: Plan) -> None:
    """Populate an empty scene. Helpers stay in the view layer for evaluation."""
    checks.check_expansion(plan)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1
    for key, value in _metadata(plan):
        scene[key] = value
    helpers = bpy.data.collections.new("Sculta Controls")
    helpers["sculta_controls"] = True
    for part in plan.parts:
        mesh = controls(part)
        data = _mesh(part.name, mesh)
        for key, values in _attributes(part, mesh, data):
            attr = data.attributes.new(key, "FLOAT", "EDGE")
            attr.data.foreach_set("value", values)
        material = bpy.data.materials.new(part.name)
        material.diffuse_color = part.color
        data.materials.append(material)
        obj = bpy.data.objects.new(part.name, data)
        _groups(scene.collection, part.groups, create=True).objects.link(obj)
        for key, value in _identity(part):
            obj[key] = value
        frames = tuple(_frames(part, plan.meters))
        parent = None
        for i, frame in enumerate(frames[:-1]):
            node = bpy.data.objects.new(f"Transform {i + 1} · {obj.name}", None)
            helpers.objects.link(node)
            node["sculta_role"] = "transform"
            node["sculta_owner"] = part.id
            _pose(node, parent, frame)
            parent = node
        _pose(obj, parent, frames[-1])
        for name, layer in layers(part, mesh):
            modifier = obj.modifiers.new(name, layer.kind)
            for key, setting in layer.settings.items():
                setattr(modifier, key, setting)
            if layer.helper:
                spec = layer.helper
                control = _mesh(name, spec.mesh) if spec.mesh else None
                tool = bpy.data.objects.new(f"{name} · {obj.name}", control)
                tool["sculta_role"] = name
                tool["sculta_owner"] = part.id
                tool.display_type = "WIRE"
                helpers.objects.link(tool)
                _pose(tool, obj, spec.pose)
                setattr(modifier, spec.slot, tool)
    if helpers.objects:
        scene.collection.children.link(helpers)
        bpy.context.view_layer.update()
        for tool in helpers.objects:
            tool.hide_render = True
            tool.hide_set(True)
    else:
        bpy.data.collections.remove(helpers)
    bpy.context.view_layer.update()


def verify(plan: Plan) -> None:
    """Resolve objects anew by identity, rejecting missing, invalid or extra controls."""
    scene = bpy.context.scene
    if (
        len(bpy.data.scenes) != 1
        or bpy.data.libraries
        or bpy.data.texts
        or scene.unit_settings.system != "METRIC"
        or scene.unit_settings.scale_length != 1
        or any(scene.get(key) != value for key, value in _metadata(plan))
    ):
        raise ProtocolError("Unexpected scene metadata or dependencies")
    graph = bpy.context.evaluated_depsgraph_get()
    objects = {obj["sculta_id"]: obj for obj in scene.objects if "sculta_id" in obj}
    expected: set[Object] = set()
    for part in plan.parts:
        obj = objects.get(part.id)
        if (
            obj is None
            or obj.type != "MESH"
            or not obj.visible_get()
            or obj.hide_render
            or tuple(obj.users_collection)
            != (_groups(scene.collection, part.groups, create=False),)
            or any(obj.get(key) != value for key, value in _identity(part))
            or ("sculta_reason" in obj) != bool(part.loss)
            or "sculta_role" in obj
            or "sculta_owner" in obj
        ):
            raise ProtocolError("Unexpected part identity")
        if len(obj.data.materials) != 1 or obj.active_material is None:
            raise ProtocolError("Missing part material")
        checks.check_vector(obj.active_material.diffuse_color, part.color)
        expected.add(obj)
        node = obj
        for frame in reversed(tuple(_frames(part, plan.meters))):
            if node is None:
                raise ProtocolError("Missing transform")
            if node != obj:
                checks.check_helper(node, part.id, "transform")
                if node.type != "EMPTY":
                    raise ProtocolError("Unexpected transform object")
                expected.add(node)
            checks.check_pose(node, frame)
            node = node.parent
        if node is not None:
            raise ProtocolError("Unexpected parent")
        mesh = controls(part)
        checks.check_mesh(obj.data, mesh)
        for key, values in _attributes(part, mesh, obj.data):
            attr = obj.data.attributes.get(key)
            if (
                attr is None
                or attr.domain != "EDGE"
                or attr.data_type != "FLOAT"
                or [v.value for v in attr.data] != values
            ):
                raise ProtocolError("Invalid edge weight")
        expected.update(checks.check_layers(obj, part, mesh))
        data = obj.evaluated_get(graph).data
        if (
            not data.polygons
            or not data.vertices
            or not all(isfinite(x) for vertex in data.vertices for x in vertex.co)
        ):
            raise ProtocolError("Empty or invalid evaluated geometry")
    if expected != set(bpy.data.objects) or expected != set(scene.objects):
        raise ProtocolError("Unexpected objects")
