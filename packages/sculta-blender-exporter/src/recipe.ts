import { appearance, type Controls, isCall, moves, point, scalar, Unsupported } from "./control.js";
import { BlendError } from "./error.js";
import { modifiers, profile } from "./mapping.js";
import type { Call } from "./pipe/index.js";
import type { Mesh, Modifier, Part, Transform } from "./plan.js";

const identity = { at: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } as const;
function placement(c: Call): Transform {
  const values = c.args.slice(1);
  const { at, rot, scale } = c.kwargs;
  switch (c.op) {
    case "inst":
      return {
        at: point(c, at ?? identity.at),
        rot: point(c, rot ?? identity.rot),
        scale: point(c, scale ?? identity.scale),
      };
    case "translate":
    case "move":
      return { ...identity, at: point(c, values) };
    case "rotate":
    case "rot":
      return { ...identity, rot: point(c, values) };
    case "scale":
      if (values.length === 1 && Object.keys(c.kwargs).length === 0) {
        const factor = scalar(c, values[0]);
        return { ...identity, scale: [factor, factor, factor] };
      }
      return { ...identity, scale: point(c, values) };
    default:
      throw new Unsupported(c, "This placement cannot be represented after a modifier.");
  }
}

function deformInput(c: Call, m: Modifier): string {
  switch (m.op) {
    case "bend":
    case "taper":
    case "twist": {
      const { subdivs } = c.kwargs;
      const n = scalar(c, subdivs ?? 0);
      if (!Number.isInteger(n) || n < 0 || n > 128) throw new Unsupported(c);
      // Request the original subdivision pattern without deforming the control vertices.
      return ` | deform("${m.op}",axis=${m.axis},${m.op === "taper" ? "factor" : "angle"}=0,subdivs=${n})`;
    }
    case "cut":
    case "add":
    case "intersect":
    case "array":
    case "radial":
    case "mirror":
    case "bevel":
    case "shell":
    case "solidify":
    case "subsurf":
    case "revolve":
    case "bisect":
    case "decimate":
    case "remesh":
      return "";
    default:
      return m satisfies never;
  }
}
function checkDomain(mesh: Mesh, stack: readonly Modifier[], call: Call) {
  const [first] = stack;
  if (first?.op === "mirror") {
    const i = ({ x: 0, y: 1, z: 2 } as const)[first.axis];
    if (mesh.vertices.some((p) => p[i] >= 0) && mesh.vertices.some((p) => p[i] <= 0))
      throw new Unsupported(call, "Mirror crosses the source; Sculta may union overlapping copies.");
  }
  if (first?.op === "array") {
    const separated = ([0, 1, 2] as const).some((i) => {
      const delta = first.step[i];
      if (delta === 0) return false;
      const values = mesh.vertices.map((p) => p[i]);
      return Math.abs(delta) > Math.max(...values) - Math.min(...values);
    });
    if (!separated) throw new Unsupported(call, "Overlapping copies may require a Boolean union.");
  }
}

export function origin(c: Call) {
  const op = /^[a-z][a-z0-9_]{0,63}$/.test(c.op) ? c.op : "unsupported";
  return { step: c.step, line: c.line, op };
}

type Recipe = Pick<Part, "base" | "modifiers" | "transforms" | "origin">;
export function recipe(controls: Controls, root: Call): Recipe {
  const chain: Call[] = [];
  let node = root;
  // Walk only the primary input. Boolean tool graphs belong to their own binding.
  while (isCall(node.args[0])) {
    if (chain.length >= 256) throw new BlendError("LIMIT", "Operation depth exceeded.");
    if (!appearance.has(node.op)) chain.unshift(node);
    node = node.args[0];
  }
  const transforms: Transform[] = [];
  while (chain.length) {
    const tail = chain.at(-1);
    if (!tail || (!moves.has(tail.op) && tail.op !== "inst")) break;
    transforms.unshift(placement(tail));
    chain.pop();
  }
  // Pre-modifier transforms belong to the primitive's control space, not to the output object.
  let baseCall = node;
  while (chain[0] && moves.has(chain[0].op) && baseCall.op !== "revolve") {
    baseCall = chain[0];
    chain.shift();
  }
  const [first] = chain;
  const stack: Modifier[] = [];
  if (baseCall.op === "revolve") stack.push(...modifiers(baseCall, controls));
  for (const c of chain) {
    if (c.op === "deform" && stack.length)
      throw new Unsupported(c, "Pre-subdivision changes the preceding modifier result.");
    if ((c.op === "bevel" || c.op === "radial") && stack.length)
      throw new Unsupported(c, "This operation requires the original control topology.");
    if ((c.op === "shell" || c.op === "solidify") && stack.length)
      throw new Unsupported(c, "Shell after a topology change has different inner wall geometry.");
    if (c.op === "mirror" && stack.length)
      throw new Unsupported(c, "An editable mirror requires a disjoint base.");
    stack.push(...modifiers(c, controls));
    if (stack.length > 128) throw new BlendError("LIMIT", "Too many modifiers.");
  }
  const preparation = first && stack[0] ? deformInput(first, stack[0]) : "";
  const base = baseCall.op === "revolve" ? profile(baseCall) : controls.get(baseCall, preparation);
  if (first) checkDomain(base, stack, first);
  return { base, modifiers: stack, transforms, origin: origin(chain.at(-1) ?? baseCall) };
}
