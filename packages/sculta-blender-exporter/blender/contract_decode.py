"""Strict JSON decoder for the self-contained v1 plan. No paths or references."""

import json
import re
import sys
from collections.abc import Mapping
from typing import Final, TypeAlias, assert_never

import contract as c
from contract import Op, ProtocolError

MAX_BYTES: Final = 32 * 1024 * 1024
Json: TypeAlias = str | int | float | bool | None | list["Json"] | dict[str, "Json"]
Fields: TypeAlias = Mapping[str, Json]


def _unique(pairs: list[tuple[str, Json]]) -> Fields:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ProtocolError("Duplicate field")
    return result


def _fields(value: Json, names: str) -> Fields:
    if not isinstance(value, dict) or value.keys() != set(names.split()):
        raise ProtocolError("Invalid fields")
    return value


def _array(value: Json, low: int, high: int) -> list[Json]:
    if not isinstance(value, list) or not low <= len(value) <= high:
        raise ProtocolError("Invalid list")
    return value


def _text(value: Json, pattern: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise ProtocolError("Invalid string")
    return value


def _label(value: Json, limit: int = 128) -> str:
    # JavaScript strings count UTF-16 code units, not code points.
    text = _text(value, r"[^\x00-\x1f\x7f-\x9f]+")
    if len(text.encode("utf-16-le")) > limit * 2:
        raise ProtocolError("Long label")
    if limit == 128 and not re.search(r"[^\s\ufeff]", text):
        raise ProtocolError("Blank name")
    return text


def _bool(value: Json) -> bool:
    if not isinstance(value, bool):
        raise ProtocolError("Invalid flag")
    return value


def _number(value: Json, bound: float = 1e12) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ProtocolError("Expected number")
    if not -bound <= value <= bound:
        raise ProtocolError("Number outside range")
    return float(value)


def _positive(value: Json, bound: float = 1e12) -> float:
    number = _number(value, bound)
    if number <= 0:
        raise ProtocolError("Expected positive length or ratio")
    return number


def _int(value: Json, low: int = 1, high: int = 2**53 - 1) -> int:
    number = _number(value, high)
    if not number.is_integer() or number < low:
        raise ProtocolError("Invalid integer")
    return int(number)


def _vec(value: Json) -> c.Vec3:
    x, y, z = _array(value, 3, 3)
    return _number(x), _number(y), _number(z)


def _mesh(value: Json) -> c.Mesh:
    obj = _fields(value, "vertices faces")
    vertices = tuple(map(_vec, _array(obj["vertices"], 3, 100000)))
    faces: list[tuple[int, ...]] = []
    for face in _array(obj["faces"], 0, 200000):
        indices = tuple(_int(i, 0, len(vertices) - 1) for i in _array(face, 3, 4096))
        if len(set(indices)) != len(indices):
            raise ProtocolError("Repeated vertex")
        faces.append(indices)
    return c.Mesh(vertices, tuple(faces))


def _modifier(value: Json) -> c.Modifier:
    if not isinstance(value, dict):
        raise ProtocolError("Expected modifier")
    op = Op(_text(value.get("op"), "[a-z]+"))
    match op:
        case Op.CUT | Op.ADD | Op.INTERSECT:
            obj = _fields(value, "op tool")
            return c.Boolean(op, _mesh(obj["tool"]))
        case Op.ARRAY:
            obj = _fields(value, "op count step")
            return c.Array(op, _int(obj["count"], 2, 256), _vec(obj["step"]))
        case Op.RADIAL:
            obj = _fields(value, "op count axis radius")
            return c.Radial(
                op,
                _int(obj["count"], 2, 256),
                c.Axis(_text(obj["axis"], "[xyz]")),
                _positive(obj["radius"]),
            )
        case Op.MIRROR:
            obj = _fields(value, "op axis")
            return c.Mirror(op, c.Axis(_text(obj["axis"], "[xyz]")))
        case Op.BEVEL:
            obj = _fields(value, "op edges width segments")
            return c.Bevel(
                op,
                c.Edges(_text(obj["edges"], "[a-z_]+")),
                _positive(obj["width"]),
                _int(obj["segments"], 1, 32),
            )
        case Op.SHELL | Op.SOLIDIFY:
            obj = _fields(value, "op thickness openTop offset")
            return c.Shell(
                op,
                _positive(obj["thickness"]),
                _bool(obj["openTop"]),
                _number(obj["offset"], 1),
            )
        case Op.SUBSURF:
            obj = _fields(value, "op levels crease")
            return c.Subsurf(op, _int(obj["levels"], 1, 4), _bool(obj["crease"]))
        case Op.REVOLVE:
            obj = _fields(value, "op segments")
            return c.Revolve(op, _int(obj["segments"], 3, 128))
        case Op.TWIST | Op.BEND | Op.TAPER:
            obj = _fields(value, "op axis amount")
            return c.Deform(
                op, c.Axis(_text(obj["axis"], "[xyz]")), _number(obj["amount"])
            )
        case Op.BISECT:
            obj = _fields(value, "op normal offset inner")
            return c.Bisect(
                op, _vec(obj["normal"]), _number(obj["offset"]), _bool(obj["inner"])
            )
        case Op.DECIMATE:
            obj = _fields(value, "op ratio")
            return c.Decimate(op, _positive(obj["ratio"], 1))
        case Op.REMESH:
            obj = _fields(value, "op voxel")
            return c.Remesh(op, _positive(obj["voxel"]))
        case unreachable:
            assert_never(unreachable)


def _transform(value: Json) -> c.Transform:
    obj = _fields(value, "at rot scale")
    return c.Transform(_vec(obj["at"]), _vec(obj["rot"]), _vec(obj["scale"]))


def _part(value: Json) -> c.Part:
    names = "id name groups color reference base modifiers transforms"
    if isinstance(value, dict) and "origin" in value:
        names += " origin"
        origin = _fields(value["origin"], "op step line")
        _ = _text(origin["op"], "[a-z][a-z0-9_]{0,63}")
        _ = _int(origin["step"])
        _ = _int(origin["line"])
    loss = None
    if isinstance(value, dict) and "loss" in value:
        names += " loss"
        detail = _fields(value["loss"], "op step line reason")
        loss = c.Loss(
            _text(detail["op"], "[a-z][a-z0-9_]{0,63}"),
            _int(detail["step"]),
            _int(detail["line"]),
            _label(detail["reason"], 256),
        )
    obj = _fields(value, names)
    reference, base = _mesh(obj["reference"]), _mesh(obj["base"])
    modifiers = tuple(map(_modifier, _array(obj["modifiers"], 0, 128)))
    transforms = tuple(map(_transform, _array(obj["transforms"], 0, 32)))
    if not reference.faces or not (
        base.faces or (modifiers and isinstance(modifiers[0], c.Revolve))
    ):
        raise ProtocolError("Missing faces")
    if loss and (base != reference or modifiers or transforms):
        raise ProtocolError("Expected baked reference only")
    r, g, b, a = (_number(v, sys.float_info.max) for v in _array(obj["color"], 4, 4))
    return c.Part(
        c.PartId(_text(obj["id"], "[a-f0-9]{24}")),
        _label(obj["name"]),
        tuple(map(_label, _array(obj["groups"], 0, 32))),
        (r, g, b, a),
        reference,
        base,
        modifiers,
        transforms,
        loss,
    )


def decode(data: bytes) -> c.Plan:
    """Parse only UTF-8 plans, without echoing rejected user content."""
    if len(data) > MAX_BYTES:
        raise ProtocolError("Plan too large")
    try:
        raw: Json = json.loads(data.decode("utf-8"), object_pairs_hook=_unique)
        obj = _fields(raw, "schemaVersion fingerprint engineVersion unit parts")
        _ = _int(obj["schemaVersion"], 1, 1)
        parts = tuple(map(_part, _array(obj["parts"], 1, 256)))
        if len({part.id for part in parts}) != len(parts):
            raise ProtocolError("Duplicate part id")
        return c.Plan(
            _text(obj["fingerprint"], "[0-9a-f]{64}"),
            _text(obj["engineVersion"], r"[0-9]{1,4}(?:\.[0-9]{1,4}){2}"),
            c.Unit(_text(obj["unit"], "[a-z]{1,2}")),
            parts,
        )
    except (ValueError, RecursionError):
        raise ProtocolError("Malformed plan") from None
