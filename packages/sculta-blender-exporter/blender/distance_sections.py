"""Compare local section contours, wall offsets and disconnected shells."""

from collections.abc import Iterator
from dataclasses import dataclass
from itertools import pairwise
from math import dist, fsum, ulp

from contract import ProtocolError, Vec3
from distance_mesh import (
    FLOOR,
    Bounds,
    Budget,
    Component,
    Deviation,
    Edge,
    Surface,
    bounds,
    edges,
    midpoint,
)


def _feature(actual: float, scale: float) -> None:
    limit = max(FLOOR, 1e-5 * scale)
    if scale <= 2 * limit:
        raise ProtocolError("Unresolvable local feature")
    if actual > limit:
        raise Deviation(f"Local feature error {actual:.9g} m exceeds {limit:.9g} m")


def _volume(source: float, target: float) -> None:
    if source == 0:
        raise ProtocolError("Indeterminate closed volume")
    error = abs(target - source) / abs(source)
    if error > 1e-4:
        raise Deviation(f"Relative volume error {error:.9g} exceeds 0.0001")


def _offsets(pairs: list[tuple[Bounds, Bounds]], budget: Budget) -> None:
    """Compare nested extrema, including inner-to-outer wall and bottom gaps."""
    for i, (outer, measured) in enumerate(pairs):
        budget.charge(i)
        for inner, other in pairs[:i]:
            if any(
                a > b or c < d
                for a, b, c, d in zip(
                    outer.low, inner.low, outer.high, inner.high, strict=True
                )
            ):
                continue
            for a, b, c, d in zip(
                (*outer.low, *outer.high),
                (*inner.low, *inner.high),
                (*measured.low, *measured.high),
                (*other.low, *other.high),
                strict=True,
            ):
                if a != b:
                    _feature(abs((a - b) - (c - d)), abs(a - b))


@dataclass(frozen=True, slots=True)
class _Plane:
    axis: int
    level: float

    def contours(self, mesh: Surface, region: Component) -> Iterator[list[Vec3]]:
        """Slice oriented triangles and follow opposite half-edges into loops."""
        points: dict[Edge, Vec3] = {}
        links: dict[Edge, Edge] = {}
        for face in region.faces:
            up = down = None
            for i, j in edges(face):
                a, b = mesh.vertices[i], mesh.vertices[j]
                u, v = a[self.axis], b[self.axis]
                if (u < self.level) == (v < self.level):
                    continue
                key = min(i, j), max(i, j)
                if u < v:
                    up = key
                else:
                    down = key
                t = (self.level - u) / (v - u)
                x, y, z = (s + t * (e - s) for s, e in zip(a, b, strict=True))
                point = [x, y, z]
                point[self.axis] = self.level
                points[key] = point[0], point[1], point[2]
            if up is not None and down is not None:
                links[up] = down
        while links:
            start = key = next(iter(links))
            loop: list[Vec3] = []
            while key in links:
                loop.append(points[key])
                key = links.pop(key)
            if key != start:
                raise ProtocolError("Incomplete section loop")
            yield loop


def _interior(levels: list[float]) -> float:
    """Prefer the interval through the centre, not a wider one in a side wall."""
    if len(levels) < 2:
        raise ProtocolError("Collapsed section range")
    low, high = levels[0], levels[-1]
    center = (low + high) / 2
    # Do not cut between nearly coincident seam/tessellation coordinates. The
    # probe must leave room for the feature tolerance on both sides.
    clearance = max(FLOOR, 1e-5 * (high - low), ulp(low), ulp(high))
    gaps = ((a, b) for a, b in pairwise(levels) if b - a > 2 * clearance)
    interval = min(
        gaps,
        key=lambda p: (max(p[0] - center, center - p[1], 0), p[0] - p[1]),
        default=None,
    )
    if interval is None:
        raise ProtocolError("Unresolvable section")
    return sum(interval) / 2


def _planes(
    source: tuple[Surface, Component], result: tuple[Surface, Component]
) -> Iterator[_Plane]:
    """Choose a common interior cut clear of every vertex in both triangulations."""
    for axis in range(3):
        levels = sorted(
            {
                mesh.vertices[i][axis]
                for mesh, region in (source, result)
                for face in region.faces
                for i in face
            }
        )
        yield _Plane(axis, _interior(levels))


def _cuts(loop: list[Vec3], plane: _Plane, axis: int) -> list[float]:
    """Intersect the polygon with a line using half-open edges at vertices."""
    hits: list[float] = []
    for a, b in pairwise([*loop, loop[0]]):
        u, v = a[plane.axis], b[plane.axis]
        if (u < plane.level) != (v < plane.level):
            t = (plane.level - u) / (v - u)
            hits.append(a[axis] + t * (b[axis] - a[axis]))
    return sorted(hits)


def _walls(expected: list[Vec3], actual: list[Vec3], normal: int) -> None:
    """A U-shaped section has one contour: its extrema alone lose the floor."""
    for axis in range(3):
        if axis == normal:
            continue
        across = 3 - normal - axis
        levels = sorted(
            {point[across] for loop in (expected, actual) for point in loop}
        )
        plane = _Plane(across, _interior(levels))
        source = _cuts(expected, plane, axis)
        result = _cuts(actual, plane, axis)
        if len(source) != len(result):
            raise Deviation("Section crossing count mismatch")
        for (a, b), (c, d) in zip(pairwise(source), pairwise(result), strict=True):
            _feature(abs((b - a) - (d - c)), b - a)


def _sections(
    source: tuple[Surface, Component], result: tuple[Surface, Component], budget: Budget
) -> None:
    for plane in _planes(source, result):
        budget.charge(len(source[1].faces) + len(result[1].faces))
        expected = list(plane.contours(*source))
        actual = list(plane.contours(*result))
        if len(expected) != len(actual):
            raise Deviation("Section loop count mismatch")
        pairs: list[tuple[Bounds, Bounds]] = []
        targets = [(bounds(loop), loop) for loop in actual]
        for loop in expected:
            box = bounds(loop)
            budget.charge(len(targets))
            selected = min(targets, key=lambda pair: box.difference(pair[0]))
            targets.remove(selected)
            nearest, points = selected
            _walls(loop, points, plane.axis)
            pairs.append((box, nearest))
            # Check hole centre and both radii at their own scale. The normal
            # coordinate is fixed by the cutting plane, not a profile dimension.
            scale = (
                min(
                    length for axis, length in enumerate(box.span) if axis != plane.axis
                )
                / 2
            )
            _feature(
                dist(midpoint(box.low, box.high), midpoint(nearest.low, nearest.high)),
                scale,
            )
            _feature(box.difference(nearest), scale * 2)
        _offsets(sorted(pairs, key=lambda pair: pair[0].size), budget)


def compare(
    source: tuple[Surface, list[Component]],
    result: tuple[Surface, list[Component]],
    budget: Budget,
) -> None:
    """Pair geometrically, never by source index or the order modifiers emit faces."""
    expected, actual = source[1], list(result[1])
    if len(expected) != len(actual):
        raise Deviation("Connected component count mismatch")
    pairs: list[tuple[Bounds, Bounds]] = []
    for region in sorted(expected, key=lambda c: c.box.size):
        budget.charge(len(actual))
        nearest = min(actual, key=lambda c: region.box.difference(c.box))
        actual.remove(nearest)
        if (region.euler, region.boundaries) != (nearest.euler, nearest.boundaries):
            raise Deviation("Surface topology mismatch")
        _feature(region.box.difference(nearest.box), region.box.size)
        pairs.append((region.box, nearest.box))
        if not region.boundaries:
            _volume(region.volume, nearest.volume)
            _sections((source[0], region), (result[0], nearest), budget)
    _offsets(pairs, budget)
    if all(not c.boundaries for c in expected):
        _volume(fsum(c.volume for c in expected), fsum(c.volume for c in result[1]))
