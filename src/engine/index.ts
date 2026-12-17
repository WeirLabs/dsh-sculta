import { Worker } from "node:worker_threads";
import { type Plan, planSchema } from "../../packages/sculta-blender-exporter/src/plan.js";
import {
  EngineError,
  type Job,
  type ProbeResult,
  probeSchema,
  type Result,
  resultSchema,
} from "./protocol.js";

export {
  type Change,
  type Command,
  changeSchema,
  commandSchema,
  EngineError,
  type Result,
} from "./protocol.js";

const workerUrl = new URL(
  import.meta.url.endsWith(".ts") ? "../../dist/worker.js" : "./worker.js",
  import.meta.url,
);

async function dispatch(job: Job, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  const worker = new Worker(workerUrl, {
    workerData: job,
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
  });
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  let cleanup: (() => void) | undefined;
  try {
    const promise = new Promise<unknown>((resolve, reject) => {
      const abort = () => reject(deadline.reason);
      deadline.addEventListener("abort", abort, { once: true });
      cleanup = () => deadline.removeEventListener("abort", abort);
      worker.once("message", resolve);
      worker.once("messageerror", reject);
      worker.once("error", reject);
      worker.once("exit", (code) =>
        reject(new EngineError("runtime", `Worker exited before replying (${code})`)),
      );
    });
    return await promise;
  } finally {
    cleanup?.();
    await worker.terminate();
  }
}
export async function probe(entry: string, signal: AbortSignal): Promise<void> {
  probeSchema.parse(await dispatch({ entry }, signal));
}
export async function capabilities(entry: string, signal: AbortSignal): Promise<ProbeResult["capabilities"]> {
  return probeSchema.parse(await dispatch({ entry, discover: true }, signal)).capabilities;
}
export async function run(
  entry: string,
  request: NonNullable<Job["request"]>,
  signal: AbortSignal,
): Promise<Result> {
  const { bytes, ...result } = resultSchema.parse(await dispatch({ entry, request }, signal));
  return bytes ? { ...result, bytes } : result;
}
export async function blendPlan(
  entry: string,
  blend: NonNullable<Job["blend"]>,
  signal: AbortSignal,
): Promise<Plan> {
  return planSchema.parse(await dispatch({ entry, blend }, signal));
}
