"""Compare one evaluated Blender object with the world-space Sculta reference."""

from math import isfinite
from time import monotonic

import bpy
from contract import Mesh, Part, ProtocolError, Vec3
from distance_mesh import (
    FLOOR,
    MAX_TRIANGLES,
    MAX_VERTICES,
    Budget,
    Deviation,
    Surface,
    components,
    surface,
)
from distance_samples import directed
from distance_sections import compare


def _evaluated(obj: bpy.types.Object) -> Surface:
    """Use the evaluated mesh's actual triangulation, including non-planar quads."""
    graph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(graph)
    data = evaluated.data
    if not isinstance(data, bpy.types.Mesh) or not evaluated.is_evaluated:
        raise ProtocolError("Expected an evaluated mesh")
    # Bound expansion before materializing the tessellation or allocating tuples.
    count = len(data.loops) - 2 * len(data.polygons)
    if (
        count > MAX_TRIANGLES
        or len(data.edges) > MAX_TRIANGLES * 3
        or len(data.vertices) > MAX_VERTICES
    ):
        raise ProtocolError("Evaluated geometry exceeds verification budget")
    if any(edge.is_loose for edge in data.edges):
        raise ProtocolError("Unexpected loose edge")
    transform = evaluated.matrix_world
    # Blender accounts for negative object scale when transforming normals.
    reversed_winding = transform.is_negative
    rows = tuple((row[0], row[1], row[2], row[3]) for row in transform)
    points: list[Vec3] = []
    for vertex in data.vertices:
        x, y, z = vertex.co
        a, b, c = (r * x + s * y + t * z + u for r, s, t, u in rows[:3])
        points.append((a, b, c))
    faces = tuple(
        (c, b, a) if reversed_winding else (a, b, c)
        for a, b, c in (tri.vertices for tri in data.loop_triangles)
    )
    if len(faces) != count:
        raise ProtocolError("Incomplete evaluated triangulation")
    return surface(Mesh(tuple(points), faces))


def measure(obj: bpy.types.Object, part: Part, meters: float) -> float:
    """Return maximum bidirectional sampled distance in metres, or fail closed."""
    budget = Budget(monotonic() + 20)
    reference = part.reference
    if (
        not isfinite(meters)
        or meters <= 0
        or len(reference.vertices) > MAX_VERTICES
        or len(reference.faces) > MAX_TRIANGLES
    ):
        raise ProtocolError("Invalid scale or reference size")
    world = tuple(
        (x * meters, y * meters, z * meters) for x, y, z in reference.vertices
    )
    try:
        source = surface(Mesh(world, reference.faces), weld_seams=True)
        regions = list(components(source))
    except Deviation as error:
        raise ProtocolError("Invalid reference surface") from error
    try:
        actual = _evaluated(obj)
    except (ReferenceError, RuntimeError) as error:
        raise ProtocolError("Unable to evaluate Blender geometry") from error
    budget.charge()
    diagonal = source.box.size
    difference = source.box.difference(actual.box)
    if difference > max(FLOOR, 1e-5 * diagonal):
        raise Deviation(f"World bounds or dimensions differ by {difference:.9g} m")
    compare((source, regions), (actual, list(components(actual))), budget)
    maximum = max(directed(source, actual, budget), directed(actual, source, budget))
    budget.charge()
    if maximum > max(FLOOR, 1e-4 * diagonal):
        raise Deviation(f"Surface distance {maximum:.9g} m")
    return maximum
