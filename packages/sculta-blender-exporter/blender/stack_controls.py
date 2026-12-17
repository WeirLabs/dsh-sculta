"""Model-space control geometry. Never infer editable inputs from reference faces."""

from collections.abc import Iterator
from math import pi, tau
from typing import Final, assert_never

import contract as c
from mathutils import Vector

ZERO: Final[c.Vec3] = (0.0, 0.0, 0.0)
ONE: Final[c.Vec3] = (1.0, 1.0, 1.0)


def controls(part: c.Part) -> c.Mesh:
    """Keep only the outer skin on open boxes and place the radial seed."""
    vertices, faces = part.base.vertices, part.base.faces
    for op in part.modifiers:
        match op:
            case c.Shell():
                if op.open_top:
                    top = max(p[2] for p in vertices)
                    faces = tuple(face for face in faces if any(vertices[i][2] != top for i in face))
            case c.Radial():
                dx, dy = (0, op.radius) if op.axis == c.Axis.X else (op.radius, 0)
                vertices = tuple((x + dx, y + dy, z) for x, y, z in vertices)
            case c.Boolean() | c.Array() | c.Mirror() | c.Bevel() | c.Subsurf():
                continue
            case c.Revolve() | c.Deform() | c.Bisect() | c.Decimate() | c.Remesh():
                continue
            case unreachable:
                assert_never(unreachable)
    return c.Mesh(vertices, faces)


def edges(mesh: c.Mesh) -> tuple[tuple[int, int], ...]:
    """Only the closed Screw profile has explicit loose edges."""
    if mesh.faces:
        return ()
    n = len(mesh.vertices)
    return tuple((i, (i + 1) % n) for i in range(n))


def weights(mesh: c.Mesh, selection: c.Edges) -> Iterator[tuple[int, int]]:
    """Select box edge pairs by coordinates independently of Blender's edge order."""
    low = min(p[2] for p in mesh.vertices)
    high = max(p[2] for p in mesh.vertices)
    for face in mesh.faces:
        for i, j in zip(face, (*face[1:], face[0]), strict=True):
            a, b = mesh.vertices[i], mesh.vertices[j]
            match selection:
                case c.Edges.VERTICAL:
                    selected = a[:2] == b[:2]
                case c.Edges.BOTTOM_RIM:
                    selected = a[2] == b[2] == low
                case c.Edges.TOP_RIM:
                    selected = a[2] == b[2] == high
                case c.Edges.OUTER_RIM:
                    selected = a[2] == b[2] and a[2] in (low, high)
                case c.Edges.SHARP | c.Edges.ALL:
                    selected = True
                case unreachable:
                    assert_never(unreachable)
            if selected:
                yield min(i, j), max(i, j)


def center(mesh: c.Mesh) -> c.Vec3:
    x, y, z = ((min(axis) + max(axis)) / 2 for axis in zip(*mesh.vertices, strict=True))
    return x, y, z


def cutter(tool: c.Mesh) -> tuple[c.Mesh, c.Vec3]:
    """Place the editable pivot at the tool, so scaling keeps its hole centered."""
    a, b, d = center(tool)
    local = tuple((x - a, y - b, z - d) for x, y, z in tool.vertices)
    return c.Mesh(local, tool.faces), (a, b, d)


def plane(mesh: c.Mesh, op: c.Bisect) -> tuple[c.Mesh, c.Vec3]:
    """A closed half-space proxy: its near face lies on the cutting plane."""
    normal = Vector(op.normal).normalized()
    if not normal.length:
        raise c.ProtocolError("Invalid clipping normal")
    mid = Vector(center(mesh))
    pivot = mid + normal * (op.offset - normal.dot(mid))
    extent = 2 * max((Vector(p) - pivot).length for p in mesh.vertices)
    tangent = normal.orthogonal().normalized()
    across = normal.cross(tangent)
    vertices = []
    for depth in (-1, 0) if op.inner else (0, 1):
        for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            p = (normal * depth + tangent * u + across * v) * extent
            vertices.append((p.x, p.y, p.z))
    faces = ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))
    return c.Mesh(tuple(vertices), faces), (pivot.x, pivot.y, pivot.z)


def pivot(mesh: c.Mesh, op: c.Radial | c.Deform) -> c.Transform:
    """Orient Simple Deform's local axes or provide one positive angular step."""
    axis = list(c.Axis).index(op.axis)
    match op:
        case c.Radial():
            rot = [0.0] * 3
            rot[axis] = tau / op.count
            return c.Transform(ZERO, (rot[0], rot[1], rot[2]), ONE)
        case c.Deform():
            location = list(center(mesh))
            rotation = ZERO
            match op.op:
                case c.Op.TAPER:
                    location[axis] = min(p[axis] for p in mesh.vertices)
                case c.Op.BEND:
                    # Blender's Z bend maps local X towards local Y. Sculta
                    # bends X/Y towards Z, and Z towards X (Blender Y bend).
                    rotation = ((pi / 2, 0, 0), (pi / 2, 0, pi / 2), ZERO)[axis]
                case c.Op.TWIST:
                    rotation = ZERO
                case unreachable:
                    assert_never(unreachable)
            return c.Transform((location[0], location[1], location[2]), rotation, ONE)
        case unreachable:
            assert_never(unreachable)
