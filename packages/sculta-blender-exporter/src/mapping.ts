import { type Controls, isCall, list, point, scalar, Unsupported } from "./control.js";
import type { Call, Value } from "./pipe/index.js";
import type { Axis, Mesh, Modifier, Vec3 } from "./plan.js";

export function axis(c: Call, value: Value | undefined): Axis {
  if (value === "x" || value === "y" || value === "z") return value;
  throw new Unsupported(c, "Unknown axis.");
}
function flag(c: Call, value: Value): boolean {
  if (typeof value !== "boolean") throw new Unsupported(c);
  return value;
}
function shift(mesh: Mesh, delta: Vec3): Mesh {
  const [dx, dy, dz] = delta;
  return { vertices: mesh.vertices.map(([x, y, z]) => [x + dx, y + dy, z + dz]), faces: mesh.faces };
}
function bounded(c: Call, value: number, [min, max]: readonly [number, number]) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Unsupported(c, `Expected an integer between ${min} and ${max}.`);
  return value;
}
function positive(c: Call, value: number) {
  if (value <= 0) throw new Unsupported(c, "The editable modifier requires a positive length.");
  return value;
}

export function profile(c: Call): Mesh {
  const { profile: section } = c.kwargs;
  const loop = c.args[0] ?? section;
  if (!list(loop) || loop.length < 4 || Object.keys(c.kwargs).some((k) => !["profile", "segs"].includes(k)))
    throw new Unsupported(c);
  const vertices = loop.map((p): Vec3 => {
    if (!list(p) || p.length !== 2) throw new Unsupported(c);
    return [scalar(c, p[0]), 0, scalar(c, p[1])];
  });
  const first = vertices[0],
    last = vertices.pop();
  if (!first || !last || first[0] !== last[0] || first[2] !== last[2] || vertices.some((p) => p[0] <= 0))
    throw new Unsupported(c, "Only closed profiles off the axis can use Screw.");
  return { vertices, faces: [] };
}

export function modifiers(c: Call, controls: Controls): readonly Modifier[] {
  const arg = (key: string, n: number) => c.kwargs[key] ?? c.args[n];
  const number = (key: string, n: number, fallback?: number) => scalar(c, arg(key, n) ?? fallback);
  const { factor, angle, axis: direction } = c.kwargs;
  switch (c.op) {
    case "cut":
    case "sub":
    case "diff":
    case "add":
    case "intersect": {
      const op = c.op === "add" || c.op === "intersect" ? c.op : "cut";
      const operand = arg("b", 1);
      if (!isCall(operand)) throw new Unsupported(c, "Expected one editable Boolean operand.");
      const tool = controls.get(operand);
      const at = arg("at", 2);
      if (at === undefined) return [{ op, tool }];
      const points = list(at) && list(at[0]) ? at : [at];
      if (!points.length || points.length > 128 || points.length * tool.vertices.length > 100000)
        throw new Unsupported(c, "Boolean batch exceeds the editable range.");
      return points.map((p) => ({ op, tool: shift(tool, point(c, p)) }));
    }
    case "mirror":
      return [{ op: "mirror", axis: axis(c, arg("axis", 1)) }];
    case "array":
    case "pattern_linear":
      return [{ op: "array", count: bounded(c, number("n", 1), [2, 256]), step: point(c, arg("step", 2)) }];
    case "radial":
    case "pattern_radial":
      return [
        {
          op: "radial",
          count: bounded(c, number("n", 1), [2, 256]),
          axis: axis(c, arg("axis", 3) ?? "z"),
          radius: positive(c, number("r", 2)),
        },
      ];
    case "bevel": {
      const edges = arg("edges", 1);
      if (
        edges !== "all" &&
        edges !== "vertical" &&
        edges !== "top_rim" &&
        edges !== "bottom_rim" &&
        edges !== "sharp" &&
        edges !== "outer_rim"
      )
        throw new Unsupported(c, "Cannot identify this edge selector reliably.");
      return [
        {
          op: "bevel",
          edges,
          width: positive(c, number("w", 2)),
          segments: bounded(c, number("segs", 3, 1), [1, 32]),
        },
      ];
    }
    case "shell":
    case "solidify": {
      const shell = c.op === "shell";
      const offset = shell ? -1 : number("offset", 2, -1);
      if (Math.abs(offset) > 1) throw new Unsupported(c, "Solidify offset must be between -1 and 1.");
      return [
        {
          op: c.op,
          thickness: positive(c, number("t", 1)),
          openTop: flag(c, arg("open_top", shell ? 2 : 3) ?? shell),
          offset,
        },
      ];
    }
    case "subdiv":
    case "subsurf":
      return [
        {
          op: "subsurf",
          levels: bounded(c, number("levels", 1, 1), [1, 4]),
          crease: flag(c, arg("crease", 2) ?? false),
        },
      ];
    case "revolve":
      return [{ op: "revolve", segments: bounded(c, number("segs", 1, 32), [3, 128]) }];
    case "deform": {
      const op = arg("mode", 1);
      if (op !== "twist" && op !== "bend" && op !== "taper") throw new Unsupported(c);
      const amount = op === "taper" ? scalar(c, factor ?? 0.5) : scalar(c, angle ?? 45);
      return [{ op, axis: axis(c, direction ?? "z"), amount }];
    }
    case "bisect":
      return [
        {
          op: "bisect",
          normal: point(c, arg("normal", 1)),
          offset: number("offset", 2, 0),
          inner: flag(c, arg("clear_inner", 3) ?? false),
        },
      ];
    case "decimate":
    case "lod":
      throw new Unsupported(
        c,
        "Sculta and Blender collapse different edges; the reduced surfaces are not interchangeable.",
      );
    case "remesh":
      throw new Unsupported(
        c,
        "The Sculta Surface Nets result cannot be reproduced by Blender voxel remeshing.",
      );
    default:
      throw new Unsupported(c);
  }
}
