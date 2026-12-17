import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BlendError } from "./error.js";
import { type Plan, planSchema } from "./plan.js";
import { type Execution, run } from "./runner/process.js";
import { type Conversion, hash, limit, verify } from "./runner/result.js";

export type { Execution } from "./runner/process.js";

let busy = false;

async function job(raw: Plan, execution: Execution, signal: AbortSignal): Promise<Conversion> {
  const {
    root,
    executable,
    service,
    script = fileURLToPath(new URL("../blender/main.py", import.meta.url)),
  } = execution;
  if (![root, executable, script].every(isAbsolute))
    throw new BlendError("PROCESS", "Expected absolute Blender paths.");
  signal.throwIfAborted();
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) throw new BlendError("INPUT", "Invalid Blender plan.");
  const json = JSON.stringify(parsed.data);
  if (Buffer.byteLength(json) > limit) throw new BlendError("LIMIT", "Plan exceeds 32 MiB.");
  const bytes = Buffer.from(json);
  const input = hash(bytes);
  const argv = [
    executable,
    "--background",
    "--factory-startup",
    "--disable-autoexec",
    "--offline-mode",
    "--python-exit-code",
    "1",
    "--python",
    script,
    "--",
    input,
  ];
  const cwd = await mkdtemp(join(root, "blend-"));
  try {
    await writeFile(join(cwd, "plan.json"), bytes, { flag: "wx", mode: 0o600, signal });
    const result = await run(service, argv, { cwd, signal });
    return await verify(cwd, parsed.data, { input, result });
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 2 });
  }
}

export async function convert(plan: Plan, execution: Execution, signal: AbortSignal): Promise<Conversion> {
  if (busy) throw new BlendError("LIMIT", "Blender is busy.");
  const deadline = AbortSignal.timeout(60000);
  const active = AbortSignal.any([signal, deadline]);
  busy = true;
  try {
    const result = await job(plan, execution, active);
    active.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw new BlendError("PROCESS", "Conversion cancelled.");
    if (deadline.aborted) throw new BlendError("LIMIT", "Blender timed out after 60 seconds.");
    if (error instanceof BlendError) throw error;
    throw new BlendError("PROCESS", "Blender execution failed.");
  } finally {
    busy = false;
  }
}
