"""Immutable Blender-side values for the v1 plan in src/plan.ts."""

from dataclasses import dataclass
from enum import StrEnum, auto
from typing import Literal, NewType, TypeAlias

PartId = NewType("PartId", str)
Vec3: TypeAlias = tuple[float, float, float]


@dataclass(frozen=True, slots=True)
class ProtocolError(Exception):
    reason: str

    def __str__(self) -> str:
        return self.reason


class Axis(StrEnum):
    X = auto()
    Y = auto()
    Z = auto()


class Edges(StrEnum):
    VERTICAL = auto()
    TOP_RIM = auto()
    BOTTOM_RIM = auto()
    ALL = auto()
    SHARP = auto()
    OUTER_RIM = auto()


class Op(StrEnum):
    CUT = auto()
    ADD = auto()
    INTERSECT = auto()
    ARRAY = auto()
    RADIAL = auto()
    MIRROR = auto()
    BEVEL = auto()
    SHELL = auto()
    SOLIDIFY = auto()
    SUBSURF = auto()
    REVOLVE = auto()
    TWIST = auto()
    BEND = auto()
    TAPER = auto()
    BISECT = auto()
    DECIMATE = auto()
    REMESH = auto()


@dataclass(frozen=True, slots=True)
class Mesh:
    vertices: tuple[Vec3, ...]
    faces: tuple[tuple[int, ...], ...]


@dataclass(frozen=True, slots=True)
class Boolean:
    op: Literal[Op.CUT, Op.ADD, Op.INTERSECT]
    tool: Mesh


@dataclass(frozen=True, slots=True)
class Array:
    op: Literal[Op.ARRAY]
    count: int
    step: Vec3


@dataclass(frozen=True, slots=True)
class Radial:
    op: Literal[Op.RADIAL]
    count: int
    axis: Axis
    radius: float


@dataclass(frozen=True, slots=True)
class Mirror:
    op: Literal[Op.MIRROR]
    axis: Axis


@dataclass(frozen=True, slots=True)
class Bevel:
    op: Literal[Op.BEVEL]
    edges: Edges
    width: float
    segments: int


@dataclass(frozen=True, slots=True)
class Shell:
    op: Literal[Op.SHELL, Op.SOLIDIFY]
    thickness: float
    open_top: bool
    offset: float


@dataclass(frozen=True, slots=True)
class Subsurf:
    op: Literal[Op.SUBSURF]
    levels: int
    crease: bool


@dataclass(frozen=True, slots=True)
class Revolve:
    op: Literal[Op.REVOLVE]
    segments: int


@dataclass(frozen=True, slots=True)
class Deform:
    op: Literal[Op.TWIST, Op.BEND, Op.TAPER]
    axis: Axis
    amount: float


@dataclass(frozen=True, slots=True)
class Bisect:
    op: Literal[Op.BISECT]
    normal: Vec3
    offset: float
    inner: bool


@dataclass(frozen=True, slots=True)
class Decimate:
    op: Literal[Op.DECIMATE]
    ratio: float


@dataclass(frozen=True, slots=True)
class Remesh:
    op: Literal[Op.REMESH]
    voxel: float


Modifier: TypeAlias = (
    Boolean
    | Array
    | Radial
    | Mirror
    | Bevel
    | Shell
    | Subsurf
    | Revolve
    | Deform
    | Bisect
    | Decimate
    | Remesh
)


@dataclass(frozen=True, slots=True)
class Transform:
    at: Vec3
    rot: Vec3
    scale: Vec3


@dataclass(frozen=True, slots=True)
class Loss:
    op: str
    step: int
    line: int
    reason: str


@dataclass(frozen=True, slots=True)
class Part:
    id: PartId
    name: str
    groups: tuple[str, ...]
    color: tuple[float, float, float, float]
    reference: Mesh
    base: Mesh
    modifiers: tuple[Modifier, ...]
    transforms: tuple[Transform, ...]
    loss: Loss | None = None

    @property
    def state(self) -> Literal["editable", "base", "baked"]:
        if self.loss is not None:
            return "baked"
        return "editable" if self.modifiers else "base"


class Unit(StrEnum):
    M = auto()
    CM = auto()
    MM = auto()
    UM = auto()
    IN = auto()
    FT = auto()


@dataclass(frozen=True, slots=True)
class Plan:
    fingerprint: str
    engine_version: str
    unit: Unit
    parts: tuple[Part, ...]
    schema_version: Literal[1] = 1

    @property
    def meters(self) -> float:
        return {
            "m": 1.0,
            "cm": 0.01,
            "mm": 0.001,
            "um": 1e-6,
            "in": 0.0254,
            "ft": 0.3048,
        }[self.unit]
