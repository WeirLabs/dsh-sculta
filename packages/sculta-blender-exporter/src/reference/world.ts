import { BlendError } from "../error.js";
import type { Vec3 } from "../plan.js";
import { type Document, get, invalid, type Node } from "./glb.js";

// Column vectors, including the translated origin in the last column.
export type Frame = readonly [Vec3, Vec3, Vec3, Vec3];
export function apply([a, b, c, t]: Frame, [x, y, z]: Vec3, point = true): Vec3 {
  return [
    a[0] * x + b[0] * y + c[0] * z + (point ? t[0] : 0),
    a[1] * x + b[1] * y + c[1] * z + (point ? t[1] : 0),
    a[2] * x + b[2] * y + c[2] * z + (point ? t[2] : 0),
  ];
}
function local(node: Node): Frame {
  if (node.matrix) {
    const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = node.matrix;
    return [
      [a, b, c],
      [d, e, f],
      [g, h, i],
      [x, y, z],
    ];
  }
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const norm = x * x + y * y + z * z + w * w;
  if (Math.abs(norm - 1) > 1e-5) invalid();
  const k = 2 / norm;
  const [a, b, c] = node.scale ?? [1, 1, 1];
  return [
    [a * (1 - k * (y * y + z * z)), a * k * (x * y + z * w), a * k * (x * z - y * w)],
    [b * k * (x * y - z * w), b * (1 - k * (x * x + z * z)), b * k * (y * z + x * w)],
    [c * k * (x * z + y * w), c * k * (y * z - x * w), c * (1 - k * (x * x + y * y))],
    node.translation ?? [0, 0, 0],
  ];
}
export function scene(doc: Document, metres: number) {
  const visited = new Set<number>();
  const parts: {
    readonly node: number;
    readonly name: string;
    readonly mesh: number;
    readonly groups: readonly string[];
    readonly world: Frame;
    readonly reversed: boolean;
  }[] = [];
  function visit(id: number, parent: Frame, groups: readonly string[]) {
    if (visited.has(id)) invalid();
    if (groups.length > 32) throw new BlendError("LIMIT", "Too many nested groups.");
    visited.add(id);
    const node = get(doc.nodes, id);
    const [x, y, z, t] = local(node);
    const world: Frame = [
      apply(parent, x, false),
      apply(parent, y, false),
      apply(parent, z, false),
      apply(parent, t),
    ];
    const [a, b, c] = world;
    const det =
      a[0] * (b[1] * c[2] - b[2] * c[1]) -
      b[0] * (a[1] * c[2] - a[2] * c[1]) +
      c[0] * (a[1] * b[2] - a[2] * b[1]);
    if (!Number.isFinite(det) || det === 0) invalid();
    if (node.mesh !== undefined) {
      get(doc.meshes, node.mesh);
      parts.push({ name: node.name, node: id, mesh: node.mesh, groups, world, reversed: det < 0 });
    }
    for (const child of node.children ?? []) visit(child, world, [...groups, node.name]);
  }
  // Compose Y-up metres -> Z-up model units once, above every scene root.
  const factor = 1 / metres;
  const root: Frame = [
    [factor, 0, 0],
    [0, 0, factor],
    [0, -factor, 0],
    [0, 0, 0],
  ];
  for (const id of doc.scenes[0].nodes) visit(id, root, []);
  if (visited.size !== doc.nodes.length || !parts.length) invalid();
  return parts;
}
