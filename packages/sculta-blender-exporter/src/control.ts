import type { ScultaEngine } from "sculta-3d";
import { BlendError } from "./error.js";
import type { Call, Value } from "./pipe/index.js";
import { isCall, isList as list } from "./pipe/limits.js";

export { isCall, list };

import type { Mesh, Vec3 } from "./plan.js";

export class Unsupported extends Error {
  override readonly name = "Unsupported";
  constructor(
    readonly call: Call,
    reason = "This operation has no verified modifier mapping.",
  ) {
    super(reason);
  }
}
export function scalar(call: Call, value: Value | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Unsupported(call, "Expected a finite scalar parameter.");
  return value;
}
export function point(call: Call, value: Value | undefined): Vec3 {
  if (!list(value) || value.length !== 3)
    throw new Unsupported(call, "Expected a three-dimensional coordinate.");
  return [scalar(call, value[0]), scalar(call, value[1]), scalar(call, value[2])];
}

const solids = new Set([
  "box",
  "cyl",
  "cone",
  "sphere",
  "icosphere",
  "torus",
  "pipe",
  "extrude2d",
  "loft",
  "sheet",
  "gear",
  "arc_tube",
  "tube",
  "thread",
  "text3d",
  "sweep",
]);
export const moves = new Set(["move", "translate", "rot", "rotate", "scale", "align_z0", "align"]);
export const appearance = new Set(["color", "mat", "material", "group", "pivot", "smooth", "flat"]);

// Only emit constant arguments to whitelisted Sculta constructors. Never use input text as a program fragment.
function literal(call: Call, value: Value): string {
  if (list(value)) {
    const elements = value.map((v) => literal(call, v)).join(",");
    return value.every((v) => typeof v === "number") ? `(${elements})` : `[${elements}]`;
  }
  if (isCall(value) || (typeof value === "string" && /["\\\r\n]/.test(value))) throw new Unsupported(call);
  return JSON.stringify(value);
}
function expression(call: Call): string {
  const [input, ...args] = call.args;
  if (appearance.has(call.op) && isCall(input)) return expression(input);
  const options = Object.entries(call.kwargs).map(([k, v]) => {
    if (!/^[a-zA-Z_]\w*$/.test(k)) throw new Unsupported(call);
    return `${k}=${literal(call, v)}`;
  });
  const render = (values: readonly Value[]) =>
    `${call.op}(${[...values.map((v) => literal(call, v)), ...options].join(",")})`;
  if (moves.has(call.op) && isCall(input)) return `${expression(input)} | ${render(args)}`;
  if (!solids.has(call.op))
    throw new Unsupported(call, "The operand must be a primitive or a transformed control mesh.");
  return render(call.args);
}

function parseObj(bytes: Uint8Array): Mesh {
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  if (bytes.length > 16 * 1024 * 1024) throw new BlendError("LIMIT", "Control mesh exceeds the job budget.");
  for (const line of new TextDecoder().decode(bytes).split("\n")) {
    if (line.startsWith("v ")) {
      const [x, y, z] = line.slice(2).trim().split(/\s+/).map(Number);
      if (x === undefined || y === undefined || z === undefined || ![x, y, z].every(Number.isFinite))
        throw new BlendError("REPLAY", "Invalid control vertex.");
      vertices.push([x, y, z]);
    } else if (line.startsWith("f ")) {
      faces.push(
        line
          .slice(2)
          .trim()
          .split(/\s+/)
          .map((s) => Number(s.split("/")[0]) - 1),
      );
    }
  }
  return { vertices, faces };
}

// Cache scoped to this plan; two tools may share geometry, never a Blender modifier target.
export class Controls {
  private readonly saved = new Map<string, Mesh>();
  constructor(private readonly engine: ScultaEngine) {}
  get(call: Call, preparation = ""): Mesh {
    const code = `control = ${expression(call)}${preparation}`;
    const cached = this.saved.get(code);
    if (cached) return cached;
    if (this.saved.size >= 512 || code.length > 65536)
      throw new BlendError("LIMIT", "Too many or oversized control shapes.");
    const s = this.engine.createSession();
    try {
      const o = s.eval(code, { dialect: "pipe", strict: true });
      const { control } = o.parts;
      if (!o.ok || o.boolean_approximate || !control)
        throw new Unsupported(call, "An equivalent control mesh could not be constructed.");
      const mesh = parseObj(s.exportBytes("obj", { part: "control" }));
      if (!mesh.faces.length || mesh.vertices.length !== control.verts)
        throw new BlendError("REPLAY", "Incomplete control geometry.");
      this.saved.set(code, mesh);
      return mesh;
    } finally {
      s.free();
    }
  }
}
