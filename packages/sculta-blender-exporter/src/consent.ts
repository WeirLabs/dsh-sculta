import { createHash } from "node:crypto";
import { z } from "zod";
import { BlendError } from "./error.js";
import { type Analysis, type Part, type PartId, type Plan, partId, type Report } from "./plan.js";

export class BakeRequired extends BlendError {
  constructor(readonly analysis: Analysis) {
    super("CONSENT", "Review each affected part before allowing static geometry.");
  }
}
export const permissions = z
  .array(partId)
  .max(256)
  .refine((ids) => new Set(ids).size === ids.length)
  .readonly();
function description(p: Part) {
  const operations = p.modifiers.map((m) => m.op);
  const state = operations.length ? ("editable" as const) : ("base" as const);
  return { name: p.name, id: p.id, operations, state };
}
export function preview(plan: Plan): Analysis {
  const { parts, ...info } = plan;
  return {
    ...info,
    parts: parts.map((p) =>
      p.loss
        ? { ...description(p), state: "needsBake", loss: p.loss }
        : { ...description(p), origin: p.origin },
    ),
  };
}
export function receipt(plan: Plan, blenderVersion: string): Report {
  const { parts, ...info } = plan;
  return {
    ...info,
    blenderVersion,
    allBaked: parts.every((p) => p.loss !== undefined),
    parts: parts.map((p) => (p.loss ? { ...description(p), state: "baked", loss: p.loss } : description(p))),
  };
}
export function requireConsent(plan: Plan, raw: readonly string[] = []) {
  const allowed = permissions.safeParse(raw);
  const required = new Set(plan.parts.filter((p) => p.loss).map((p) => p.id));
  if (!allowed.success || allowed.data.some((id) => !required.has(id)))
    throw new BlendError("INPUT", "Expected unique bake IDs from this selection's loss report.");
  if (allowed.data.length !== required.size) throw new BakeRequired(preview(plan));
}

// A geometry mismatch is specific to both this source and the Blender executable.
// Hosts additionally retain the actual set of observed mismatches, never the approval.
export function deviationKey(part: Part, identity: string): PartId {
  return partId.parse(
    createHash("sha256").update(`${part.id}:${identity}:geometry`).digest("hex").slice(0, 24),
  );
}
export function withDeviations(plan: Plan, ids: readonly PartId[], identity: string): Plan {
  const affected = new Set(ids);
  const parts = plan.parts.map((p): Part => {
    if (!affected.delete(p.id)) return p;
    if (!p.modifiers.length || !p.origin || p.loss)
      throw new BlendError("VERIFY", "Unrecoverable geometry mismatch.");
    return {
      ...p,
      id: deviationKey(p, identity),
      base: p.reference,
      modifiers: [],
      transforms: [],
      loss: { ...p.origin, reason: "Reopened geometry differs from the Sculta reference." },
    };
  });
  if (affected.size) throw new BlendError("VERIFY", "Unknown object in validation report.");
  return { ...plan, parts };
}
