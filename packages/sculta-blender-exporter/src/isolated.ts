import { Worker } from "node:worker_threads";
import { z } from "zod";
import { BlendError, failureCode, unreachable } from "./error.js";
import { parseRequest, type Request } from "./input.js";
import { type Plan, planSchema } from "./plan.js";

const response = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("failure"), code: failureCode, detail: z.string().max(2048) }),
  z.strictObject({ kind: z.literal("plan"), plan: planSchema }),
]);
export async function isolated(input: Request, signal: AbortSignal): Promise<Plan> {
  signal.throwIfAborted();
  const workerData = parseRequest(input);
  const url = new URL(import.meta.url.endsWith(".ts") ? "../dist/worker.js" : "./worker.js", import.meta.url);
  const worker = new Worker(url, {
    workerData,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
  });
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  let detach: (() => void) | undefined;
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", () => reject(new BlendError("REPLAY", "Isolated Sculta worker failed.")));
      const abort = () => reject(deadline.reason);
      detach = () => deadline.removeEventListener("abort", abort);
      worker.once("exit", () => reject(new BlendError("REPLAY", "Sculta exited without a result.")));
      deadline.addEventListener("abort", abort, { once: true });
    });
    deadline.throwIfAborted();
    const parsed = response.safeParse(result);
    if (!parsed.success) throw new BlendError("REPLAY", "Invalid worker result.");
    const data = parsed.data;
    switch (data.kind) {
      case "plan":
        return data.plan;
      case "failure":
        throw new BlendError(data.code, data.detail);
      default:
        return unreachable(data);
    }
  } finally {
    detach?.();
    await worker.terminate();
  }
}
