"""Sampled directed surface distance using a double-precision AABB tree.

Blender's BVH works in single precision. In particular, testing tiny objects in
metres directly can underflow its barycentric products. Keep Blender's actual
vertices, but do both the search and point-triangle test in Python doubles.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from math import dist, hypot, inf, isfinite

from contract import ProtocolError, Vec3
from distance_mesh import (
    FLOOR,
    Bounds,
    Budget,
    Deviation,
    Face,
    Surface,
    bounds,
    cross,
    dot,
    edges,
    midpoint,
    sub,
)


@dataclass(frozen=True, slots=True)
class _Node:
    box: Bounds
    leaves: tuple[Face, ...]
    children: tuple[_Node, ...]


def _tree(target: Surface, faces: tuple[Face, ...]) -> _Node:
    box = bounds(target.vertices[i] for face in faces for i in face)
    if len(faces) <= 6:
        return _Node(box, faces, ())
    axis = max(range(3), key=box.span.__getitem__)
    ordered = tuple(
        sorted(faces, key=lambda f: sum(target.vertices[i][axis] for i in f))
    )
    split = len(ordered) // 2
    return _Node(
        box, (), (_tree(target, ordered[:split]), _tree(target, ordered[split:]))
    )


def _segment(p: Vec3, a: Vec3, b: Vec3) -> float:
    direction = sub(b, a)
    t = dot(sub(p, a), direction) / dot(direction, direction)
    if t <= 0:
        return dist(p, a)
    if t >= 1:
        return dist(p, b)
    x, y, z = sub(p, a)
    return hypot(x - t * direction[0], y - t * direction[1], z - t * direction[2])


def _distance(p: Vec3, triangle: tuple[Vec3, Vec3, Vec3]) -> float:
    """Interior projections use signed edge tests, otherwise use the boundary."""
    a, b, c = triangle
    ab, ac, ap = sub(b, a), sub(c, a), sub(p, a)
    normal = cross(ab, ac)
    if (
        dot(normal, cross(ab, ap)) >= 0
        and dot(normal, cross(ap, ac)) >= 0
        and dot(normal, cross(sub(c, b), sub(p, b))) >= 0
    ):
        return abs(dot(normal, ap)) / hypot(*normal)
    return min(_segment(p, a, b), _segment(p, b, c), _segment(p, c, a))


def _boundary(shape: Surface) -> Iterator[tuple[Vec3, Vec3]]:
    """Only edges with a single incident face belong to the outline."""
    sides = {edge for face in shape.faces for edge in edges(face)}
    for i, j in sides:
        if (j, i) not in sides:
            yield shape.vertices[i], shape.vertices[j]


def _outline(source: Surface, target: Surface, budget: Budget) -> None:
    """An open boundary can have a notch between surface samples."""
    boundary = tuple(_boundary(target))
    if boundary:
        for a, b in _boundary(source):
            budget.charge(2 * len(boundary))
            for p in (a, midpoint(a, b)):
                if min(_segment(p, u, v) for u, v in boundary) > max(
                    FLOOR, 1e-5 * dist(a, b)
                ):
                    raise Deviation("Open boundary mismatch")


def _samples(source: Surface) -> Iterator[tuple[Vec3, float]]:
    """Cover every vertex, edge midpoint and triangle interior exactly once."""
    local = [inf] * len(source.vertices)
    visited: set[tuple[int, int]] = set()
    for face in source.faces:
        a, b, c = source.triangle(face)
        for i, j in edges(face):
            edge = (min(i, j), max(i, j))
            if edge in visited:
                continue
            visited.add(edge)
            u, v = source.vertices[i], source.vertices[j]
            length = dist(u, v)
            local[i] = min(local[i], length)
            local[j] = min(local[j], length)
            yield midpoint(u, v), length
        x, y, z = ((u + v + w) / 3 for u, v, w in zip(a, b, c, strict=True))
        yield (x, y, z), max(dist(a, b), dist(b, c), dist(c, a))
    yield from zip(source.vertices, local, strict=True)


def directed(source: Surface, target: Surface, budget: Budget) -> float:
    """Search only boxes within tolerance; a miss proves non-equivalence."""
    _outline(source, target, budget)
    tree = _tree(target, target.faces)
    maximum = 0.0
    for point, scale in _samples(source):
        budget.charge()
        limit = max(FLOOR, 1e-4 * scale)
        best = inf
        stack = [tree]
        x, y, z = point
        while stack:
            node = stack.pop()
            a, b, c = node.box.low
            d, e, f = node.box.high
            if max(a - x, b - y, c - z, x - d, y - e, z - f) > min(limit, best):
                continue
            stack.extend(node.children)
            budget.charge(1 + len(node.leaves))
            for face in node.leaves:
                value = _distance(point, target.triangle(face))
                if not isfinite(value):
                    raise ProtocolError("Indeterminate surface distance")
                best = min(best, value)
            if best == 0:
                break
        if best > limit:
            raise Deviation(f"Sample exceeds local surface limit {limit:.9g} m")
        maximum = max(maximum, best)
    return maximum
