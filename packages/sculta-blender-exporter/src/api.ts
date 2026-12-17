import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { z } from "zod";
import {
  BakeRequired,
  deviationKey,
  permissions,
  preview,
  receipt,
  requireConsent,
  withDeviations,
} from "./consent.js";
import { BlendError } from "./error.js";
import type { Request } from "./input.js";
import { isolated } from "./isolated.js";
import { convert } from "./managed.js";
import type { Analysis, Report } from "./plan.js";
import { local } from "./runner/local.js";

const options = z.strictObject({
  blender: z.string().min(1).max(4096),
  allowBake: permissions.optional(),
  signal: z.instanceof(AbortSignal).optional(),
});
export interface Options {
  readonly blender: string;
  readonly allowBake?: readonly string[];
  readonly signal?: AbortSignal;
}
export interface Delivery {
  readonly bytes: Uint8Array;
  readonly report: Report;
  readonly distances: readonly (number | null)[];
}
export async function analyze(
  input: Request,
  signal: AbortSignal = new AbortController().signal,
): Promise<Analysis> {
  return preview(await isolated(input, signal));
}
async function identify(path: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
    return hash.digest("hex");
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new BlendError("PROCESS", "Cannot identify the selected Blender executable.");
  }
}
export async function exportBlend(input: Request, settings: Options): Promise<Delivery> {
  const parsed = options.safeParse(settings);
  if (!parsed.success) throw new BlendError("INPUT", "Specify Blender and optional unique part IDs.");
  const { blender, allowBake = [], signal = new AbortController().signal } = parsed.data;
  const planned = await isolated(input, signal);
  if (!allowBake.length) requireConsent(planned);
  const execution = await local(blender, signal);
  const identity = await identify(execution.executable, signal);
  const prior = planned.parts.filter(
    (p) => p.modifiers.length && allowBake.includes(deviationKey(p, identity)),
  );
  const plan = withDeviations(
    planned,
    prior.map((p) => p.id),
    identity,
  );
  requireConsent(plan, allowBake);
  const result = await convert(plan, execution, signal);
  if (result.deviations.length)
    throw new BakeRequired(preview(withDeviations(plan, result.deviations, identity)));
  return { bytes: result.bytes, report: receipt(plan, result.version), distances: result.distances };
}
