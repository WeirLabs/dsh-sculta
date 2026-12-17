"""Oriented triangle surfaces in world metres, independent of rendering seams."""

from collections import defaultdict
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from math import dist, fsum, hypot, isfinite
from time import monotonic
from typing import Final, TypeAlias

from contract import Mesh, ProtocolError, Vec3

Edge: TypeAlias = tuple[int, int]
Face: TypeAlias = tuple[int, int, int]
MAX_VERTICES: Final = 100_000
MAX_TRIANGLES: Final = 50_000
FLOOR: Final = 1e-10


@dataclass(frozen=True, slots=True)
class Deviation(Exception):
    """A measurable shape error, not a failure of the verification process."""

    reason: str


@dataclass(slots=True)
class Budget:
    """Charge sample and search work across both directions and all sections."""

    deadline: float
    remaining: int = 8_000_000

    def charge(self, work: int = 1) -> None:
        self.remaining -= work
        if self.remaining < 0 or monotonic() > self.deadline:
            raise ProtocolError("Geometry verification budget exceeded")


def sub(a: Vec3, b: Vec3) -> Vec3:
    return a[0] - b[0], a[1] - b[1], a[2] - b[2]


def cross(a: Vec3, b: Vec3) -> Vec3:
    x, y, z = a
    u, v, w = b
    return y * w - z * v, z * u - x * w, x * v - y * u


def dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def midpoint(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2


@dataclass(frozen=True, slots=True)
class Bounds:
    low: Vec3
    high: Vec3

    @property
    def span(self) -> Vec3:
        return sub(self.high, self.low)

    @property
    def size(self) -> float:
        return dist(self.low, self.high)

    def difference(self, other: "Bounds") -> float:
        return max(
            abs(a - b)
            for a, b in zip(
                (*self.low, *self.high, *self.span),
                (*other.low, *other.high, *other.span),
                strict=True,
            )
        )


def bounds(points: Iterable[Vec3]) -> Bounds:
    x, y, z = zip(*points, strict=True)
    return Bounds((min(x), min(y), min(z)), (max(x), max(y), max(z)))


def edges(face: Face) -> tuple[Edge, Edge, Edge]:
    a, b, c = face
    return (a, b), (b, c), (c, a)


@dataclass(frozen=True, slots=True)
class Surface:
    vertices: tuple[Vec3, ...]
    faces: tuple[Face, ...]
    box: Bounds

    def triangle(self, face: Face) -> tuple[Vec3, Vec3, Vec3]:
        a, b, c = face
        return self.vertices[a], self.vertices[b], self.vertices[c]


def surface(mesh: Mesh, *, weld_seams: bool = False) -> Surface:
    """Weld only exact GLB positions. Never repair cracks in an evaluated mesh."""
    if not mesh.vertices or not mesh.faces:
        raise ProtocolError("Empty surface")
    if len(mesh.vertices) > MAX_VERTICES or len(mesh.faces) > MAX_TRIANGLES:
        raise ProtocolError("Surface size limit")
    unique: dict[Vec3, int] = {}
    remap: list[int] = []
    for point in mesh.vertices:
        if not all(map(isfinite, point)):
            raise ProtocolError("Non-finite geometry")
        remap.append(unique.setdefault(point, len(unique)))
    if not weld_seams and len(unique) != len(mesh.vertices):
        raise Deviation("Coincident unwelded vertices in evaluated mesh")
    vertices = tuple(unique)
    faces: list[Face] = []
    for face in mesh.faces:
        if len(face) != 3 or min(face) < 0 or max(face) >= len(remap):
            raise ProtocolError("Expected indexed triangles")
        i, j, k = (remap[index] for index in face)
        a, b, c = vertices[i], vertices[j], vertices[k]
        if not hypot(*cross(sub(b, a), sub(c, a))):
            raise Deviation("Degenerate triangle")
        faces.append((i, j, k))
    return Surface(vertices, tuple(faces), bounds(vertices))


@dataclass(frozen=True, slots=True)
class Component:
    box: Bounds
    faces: tuple[Face, ...]
    euler: int
    boundaries: int
    volume: float


def _cycles(links: Mapping[int, int]) -> int:
    pending = set(links)
    count = 0
    while pending:
        first = v = next(iter(pending))
        while v in pending:
            pending.remove(v)
            v = links.get(v, -1)
        if v != first:
            raise Deviation("Broken boundary")
        count += 1
    return count


def components(shape: Surface) -> Iterator[Component]:
    """Follow opposite directed edges; reject duplicate skins and pinched fans."""
    side: dict[Edge, Face] = {}
    fans: dict[int, dict[int, int]] = defaultdict(dict)
    for face in shape.faces:
        a, b, c = face
        for i, j, k in ((a, b, c), (b, c, a), (c, a, b)):
            if (i, j) in side:
                raise Deviation("Repeated or inconsistently wound edge")
            side[i, j] = face
            fans[i][j] = k
    if len(fans) != len(shape.vertices):
        raise Deviation("Loose vertex")
    for fan in fans.values():
        starts = fan.keys() - set(fan.values())
        if len(starts) > 1:
            raise Deviation("Non-manifold boundary vertex")
        if starts:
            (end,) = set(fan.values()) - fan.keys()
            fan[end] = starts.pop()
        if _cycles(fan) != 1:
            raise Deviation("Disconnected vertex fan")
    pending = set(shape.faces)
    while pending:
        work = [pending.pop()]
        border: dict[int, int] = {}
        indices: set[int] = set()
        for face in work:
            indices.update(face)
            for a, b in edges(face):
                neighbor = side.get((b, a))
                if neighbor is None:
                    border[a] = b
                elif neighbor in pending:
                    pending.remove(neighbor)
                    work.append(neighbor)
        box = bounds(shape.vertices[i] for i in indices)
        # Translate before summing tetrahedra so remote instances do not lose volume.
        origin = midpoint(box.low, box.high)
        volume = (
            0.0
            if border
            else fsum(
                dot(sub(a, origin), cross(sub(b, origin), sub(c, origin)))
                for a, b, c in map(shape.triangle, work)
            )
            / 6
        )
        edge_count = (3 * len(work) + len(border)) // 2
        yield Component(
            box,
            tuple(work),
            len(indices) - edge_count + len(work),
            _cycles(border),
            volume,
        )
