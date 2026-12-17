import type { ScultaEngine, ScultaSession } from "sculta-3d";
import { BlendError, unreachable } from "../error.js";
import { metres, type Step, type Unit } from "../input.js";
import type { Mesh, Vec3 } from "../plan.js";
import { decode, type Glb, get, invalid } from "./glb.js";
import { apply, scene } from "./world.js";

export type Reference = {
  readonly name: string;
  readonly groups: readonly string[];
  readonly node: number;
  readonly mesh: Mesh;
  readonly color?: readonly [number, number, number, number] | undefined;
  readonly volume?: number | undefined;
};
type Result = { readonly unit: Unit; readonly version: string; readonly parts: readonly Reference[] };

function geometry({ doc, bin, access }: Glb, id: number) {
  const [p] = get(doc.meshes, id).primitives;
  const pos = get(access, p.attributes.POSITION);
  const idx = get(access, p.indices);
  if (
    pos.type !== "VEC3" ||
    pos.componentType !== 5126 ||
    idx.type !== "SCALAR" ||
    idx.componentType === 5126 ||
    idx.count % 3
  )
    invalid();
  for (const attr of Object.values(p.attributes))
    if (attr === undefined || get(access, attr).count !== pos.count) invalid();
  const color =
    p.material === undefined
      ? undefined
      : get(doc.materials, p.material).pbrMetallicRoughness?.baseColorFactor;
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  const byPosition = new Map<string, number>();
  function vertex(i: number) {
    const raw = bin.readUIntLE(idx.offset + i * idx.stride, idx.width);
    if (raw >= pos.count) invalid();
    const offset = pos.offset + raw * pos.stride;
    const point: Vec3 = [bin.readFloatLE(offset), bin.readFloatLE(offset + 4), bin.readFloatLE(offset + 8)];
    // Weld only exact float32 positions, not adjacent features within some epsilon.
    const key = point.join(",");
    const found = byPosition.get(key);
    if (found !== undefined) return found;
    if (vertices.length >= 100000) throw new BlendError("LIMIT", "Reference vertex budget exceeded.");
    byPosition.set(key, vertices.length);
    return vertices.push(point) - 1;
  }
  for (let i = 0; i < idx.count; i += 3) {
    const a = vertex(i),
      b = vertex(i + 1),
      c = vertex(i + 2);
    if (a === b || a === c || b === c) invalid();
    faces.push([a, b, c]);
  }
  return { vertices, faces, color };
}

export function references(bytes: Uint8Array, part?: string): Result {
  const glb = decode(bytes);
  const { sculta_unit: unit, sculta_version: version } = glb.doc.asset.extras;
  const nodes = scene(glb.doc, metres[unit]).filter((v) => part === undefined || v.name === part);
  if (part !== undefined && nodes.length !== 1) invalid();
  if (nodes.length > 256) throw new BlendError("LIMIT", "Reference part budget exceeded.");
  const cache = new Map<number, ReturnType<typeof geometry>>();
  let triangles = 0;
  const parts = nodes.map(({ name, node, groups, mesh, world, reversed }) => {
    const [p] = get(glb.doc.meshes, mesh).primitives;
    triangles += get(glb.access, p.indices).count / 3;
    if (triangles > 200000) throw new BlendError("LIMIT", "Reference triangle budget exceeded.");
    const data = cache.get(mesh) ?? geometry(glb, mesh);
    cache.set(mesh, data);
    const vertices = data.vertices.map((point) => {
      const result = apply(world, point);
      if (!result.every((v) => Math.abs(v) <= 1e12)) invalid();
      return result;
    });
    const faces = reversed ? data.faces.map((f) => f.toReversed()) : data.faces;
    return { name, node, groups, mesh: { vertices, faces }, color: data.color };
  });
  return { unit, version, parts };
}

function run(session: ScultaSession, steps: readonly Step[], part?: string): Result {
  for (const [i, step] of steps.entries()) {
    switch (step.kind) {
      case "tx":
        session.tx(step.action, step.tag);
        break;
      case "eval": {
        const result = session.eval(step.code, {
          strict: true,
          dialect: "pipe",
          ...(step.unit && { unit: step.unit }),
        });
        if (!result.ok || result.boolean_approximate)
          throw new BlendError("REPLAY", `Strict evaluation failed at step ${i + 1}.`);
        break;
      }
      default:
        return unreachable(step);
    }
    if (process.memoryUsage().external > 256 * 1024 * 1024)
      throw new BlendError("LIMIT", "Reference memory budget exceeded.");
  }
  const final = session.inspect();
  if (!final.ok || final.boolean_approximate) throw new BlendError("REPLAY", "Strict inspection failed.");
  const named = new Map(Object.entries(final.parts));
  if (part !== undefined && !named.has(part)) throw new BlendError("SCOPE", "Expected an addressable part.");
  // The single-part writer discards groups. Select from the full tree after checking
  // addressability; an instances-only scene can have no named parts at all.
  const result = references(session.exportSceneBytes("glb"), part);
  const expected = part === undefined ? new Set(named.keys()) : new Set([part]);
  const parts = result.parts.map((ref) => {
    const info = named.get(ref.name);
    if (!info) return ref;
    if (!expected.delete(ref.name) || !Number.isFinite(info.volume)) invalid();
    return { ...ref, volume: info.volume };
  });
  if (expected.size) invalid();
  return { ...result, parts };
}

export function replay(engine: ScultaEngine, steps: readonly Step[], part?: string): Result {
  try {
    const session = engine.createSession();
    try {
      return run(session, steps, part);
    } finally {
      session.free();
    }
  } catch (error) {
    if (error instanceof BlendError) throw error;
    throw new BlendError("REPLAY", "Strict Sculta replay failed or produced an empty scene.");
  }
}
