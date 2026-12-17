"""Translate each typed operation into the exact native layers required on disk."""

from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from math import radians, tau
from typing import TypeAlias, assert_never

import contract as c
from stack_controls import ONE, ZERO, cutter, pivot, plane


@dataclass(frozen=True, slots=True)
class Helper:
    slot: str
    pose: c.Transform
    mesh: c.Mesh | None = None


Parameter: TypeAlias = str | int | float | bool | tuple[float, ...] | None


@dataclass(frozen=True, slots=True)
class Layer:
    kind: str
    settings: Mapping[str, Parameter]
    helper: Helper | None = None


def _boolean(mesh: c.Mesh, at: c.Vec3, operation: str) -> Layer:
    return Layer(
        "BOOLEAN",
        {"solver": "EXACT", "operand_type": "OBJECT", "operation": operation},
        Helper("object", c.Transform(at, ZERO, ONE), mesh),
    )


def layers(part: c.Part, mesh: c.Mesh) -> Iterator[tuple[str, Layer]]:
    """Only fixed RNA attributes can be assigned; user strings are never keys."""
    for i, op in enumerate(part.modifiers, 1):
        name = f"{i:02} {op.op}"
        match op:
            case c.Boolean():
                operation = {
                    c.Op.CUT: "DIFFERENCE",
                    c.Op.ADD: "UNION",
                    c.Op.INTERSECT: "INTERSECT",
                }[op.op]
                tool, at = cutter(op.tool)
                yield name, _boolean(tool, at, operation)
            case c.Bisect():
                tool, at = plane(mesh, op)
                yield name, _boolean(tool, at, "DIFFERENCE")
            case c.Array() | c.Radial():
                linear = isinstance(op, c.Array)
                settings: Mapping[str, Parameter] = {
                    "fit_type": "FIXED_COUNT",
                    "count": op.count,
                    "use_constant_offset": linear,
                    "use_relative_offset": False,
                    "use_object_offset": not linear,
                    "use_merge_vertices": False,
                    "start_cap": None,
                    "end_cap": None,
                }
                match op:
                    case c.Array():
                        yield (
                            name,
                            Layer(
                                "ARRAY",
                                {
                                    **settings,
                                    "constant_offset_displace": op.step,
                                    "offset_object": None,
                                },
                            ),
                        )
                    case c.Radial():
                        yield (
                            name,
                            Layer("ARRAY", settings, Helper("offset_object", pivot(mesh, op))),
                        )
                    case unreachable:
                        assert_never(unreachable)
            case c.Mirror():
                axes = tuple(a == op.axis for a in c.Axis)
                yield (
                    name,
                    Layer(
                        "MIRROR",
                        {
                            "use_axis": axes,
                            "use_bisect_axis": (False,) * 3,
                            "use_mirror_merge": False,
                            "mirror_object": None,
                        },
                    ),
                )
            case c.Bevel():
                yield (
                    name,
                    Layer(
                        "BEVEL",
                        {
                            "limit_method": "WEIGHT",
                            "edge_weight": "bevel_weight_edge",
                            "affect": "EDGES",
                            "offset_type": "OFFSET",
                            "width": op.width,
                            "segments": op.segments,
                            "profile": 0.5,
                            "use_clamp_overlap": True,
                        },
                    ),
                )
            case c.Shell():
                yield (
                    name,
                    Layer(
                        "SOLIDIFY",
                        {
                            "solidify_mode": "EXTRUDE",
                            "thickness": op.thickness,
                            "offset": op.offset,
                            "use_even_offset": True,
                            "use_rim": True,
                            "use_quality_normals": True,
                            "use_rim_only": False,
                        },
                    ),
                )
            case c.Subsurf():
                yield (
                    name,
                    Layer(
                        "SUBSURF",
                        {
                            "subdivision_type": "CATMULL_CLARK",
                            "use_limit_surface": False,
                            "use_creases": op.crease,
                            "levels": op.levels,
                            "render_levels": op.levels,
                        },
                    ),
                )
                # Blender alternates diagonals on the nonplanar quads; Sculta
                # splits through each face center and original control corner.
                if not op.crease:
                    yield (
                        f"{i:02} diagonals",
                        Layer("TRIANGULATE", {"quad_method": "SHORTEST_DIAGONAL"}),
                    )
            case c.Revolve():
                area = sum(
                    a[0] * b[2] - a[2] * b[0]
                    for a, b in zip(
                        mesh.vertices, (*mesh.vertices[1:], mesh.vertices[0]), strict=True
                    )
                )
                yield (
                    name,
                    Layer(
                        "SCREW",
                        {
                            "axis": "Z",
                            "steps": op.segments,
                            "render_steps": op.segments,
                            "iterations": 1,
                            "angle": tau,
                            "screw_offset": 0.0,
                            "use_normal_flip": area > 0,
                            "use_normal_calculate": False,
                            "use_smooth_shade": False,
                            "object": None,
                        },
                    ),
                )
            case c.Deform():
                axis = op.axis.name
                match op.op:
                    case c.Op.TAPER:
                        amount = {"factor": op.amount}
                    case c.Op.TWIST:
                        amount = {"angle": radians(op.amount)}
                    case c.Op.BEND:
                        axis = "Y" if op.axis == c.Axis.Z else "Z"
                        amount = {"angle": radians(op.amount)}
                    case unreachable:
                        assert_never(unreachable)
                yield (
                    name,
                    Layer(
                        "SIMPLE_DEFORM",
                        {
                            "deform_method": op.op.name,
                            "deform_axis": axis,
                            "limits": (0.0, 1.0),
                            **amount,
                        },
                        Helper("origin", pivot(mesh, op)),
                    ),
                )
            case c.Decimate() | c.Remesh():
                raise c.ProtocolError("Unsupported resampling operation")
            case unreachable:
                assert_never(unreachable)
