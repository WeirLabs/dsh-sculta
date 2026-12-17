import { createHash } from "node:crypto";
import type { ScultaEngine } from "sculta-3d";
import { Controls, Unsupported } from "./control.js";
import { BlendError } from "./error.js";
import { parseRequest, type Request, type Step } from "./input.js";
import { interpret } from "./pipe/index.js";
import { type Part, type Plan, partId, planSchema } from "./plan.js";
import { origin, recipe } from "./recipe.js";
import { replay } from "./reference/index.js";

export { BakeRequired, permissions, preview, receipt, requireConsent, withDeviations } from "./consent.js";
export { BlendError } from "./error.js";
export type { History, Request, Step } from "./input.js";
export {
  type Analysis,
  analysisSchema,
  type PartId,
  type Plan,
  partId,
  planSchema,
  type Report,
  reportSchema,
} from "./plan.js";

function hash(parts: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

// Synchronous entry for hosts already running an isolated Worker with a pinned engine.
export function planWithEngine(engine: ScultaEngine, version: string, input: Request): Plan {
  const { source, part } = parseRequest(input);
  if (typeof source !== "string" && source.engineVersion !== version)
    throw new BlendError("VERSION", "The requested Sculta version is unavailable.");
  const steps: readonly Step[] = typeof source === "string" ? [{ kind: "eval", code: source }] : source.steps;
  const geometry = replay(engine, steps, part);
  if (geometry.version !== version)
    throw new BlendError("VERSION", "Sculta returned a different engine version.");
  if (!geometry.parts.length) throw new BlendError("SCOPE", "The selected scene is empty.");
  const graph = interpret(steps);
  const controls = new Controls(engine);
  const fingerprint = hash([version, steps, part]);
  const names = new Set<string>();
  let budget = 0;
  const parts = geometry.parts.map((ref): Part => {
    const { name, groups, mesh: reference, node } = ref;
    const call = graph.get(name);
    if (!call || names.has(name)) throw new BlendError("SCOPE", "Cannot establish unique source ownership.");
    names.add(name);
    const id = partId.parse(hash([fingerprint, node, groups, name]).slice(0, 24));
    const color = ref.color ?? ([0.64, 0.68, 0.74, 1] as const);
    const common = { id, name, groups, color, reference };
    try {
      const compiled = recipe(controls, call);
      budget += compiled.base.vertices.length + compiled.base.faces.length;
      for (const m of compiled.modifiers)
        if ("tool" in m) budget += m.tool.vertices.length + m.tool.faces.length;
      if (budget > 400000) throw new BlendError("LIMIT", "Control geometry exceeds the job budget.");
      return { ...common, ...compiled };
    } catch (error) {
      if (!(error instanceof Unsupported)) throw error;
      return {
        ...common,
        base: reference,
        modifiers: [],
        transforms: [],
        loss: { ...origin(error.call), reason: error.message },
      };
    }
  });
  const parsed = planSchema.safeParse({
    schemaVersion: 1,
    engineVersion: version,
    unit: geometry.unit,
    fingerprint,
    parts,
  });
  if (!parsed.success)
    throw new BlendError("LIMIT", "The generated plan is outside the supported geometry bounds.");
  return parsed.data;
}
