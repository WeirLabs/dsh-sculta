import { createHash } from "node:crypto";
import {
  link,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convert, type Execution } from "../src/managed.js";
import { planSchema } from "../src/plan.js";
import { local } from "../src/runner/local.js";

const mesh = {
  vertices: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  faces: [[0, 1, 2]],
};
const id = "1".repeat(24);
const name = `object'); __import__('os') #`;
const part = {
  id,
  name,
  groups: [],
  color: [1, 1, 1, 1],
  reference: mesh,
  base: mesh,
  modifiers: [],
  transforms: [],
};
const plan = planSchema.parse({
  schemaVersion: 1,
  fingerprint: "b".repeat(64),
  engineVersion: "0.4.7",
  unit: "m",
  parts: [part],
});
const signal = new AbortController().signal;
const bytes = Buffer.from(`BLENDER-v405REND${"\0".repeat(64)}ENDB${"\0".repeat(20)}`);
let root: string;
let executable: string;
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "runner-"));
  executable = join(root, "blender");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
function sha(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}
type Job = Parameters<Execution["service"]["spawn"]>[0];
function fixture(write: (job: Job) => Promise<string>, exitCode: number | null = 0, exited = true) {
  const terminate = vi.fn();
  const waitForExit = vi.fn(async () => exited);
  const spawn = vi.fn((job: Job) => {
    let text = "";
    return {
      terminate,
      waitForExit,
      done: write(job).then((result) => {
        text = result;
        return { exitCode };
      }),
      collected: { stdout: { readFrom: () => ({ text }) } },
    };
  });
  return { execution: { root, executable, service: { spawn } }, spawn, terminate, waitForExit };
}
async function output({ cwd }: Job, patch: Readonly<Record<string, unknown>> = {}, file = bytes) {
  const input = sha(await readFile(join(cwd, "plan.json")));
  const result = JSON.stringify({
    version: "4.5.18",
    input,
    output: sha(file),
    deviations: [],
    distances: [0],
    ...patch,
  });
  await writeFile(join(cwd, "result.json"), result);
  await writeFile(join(cwd, "output.blend"), file);
  return `SCULTA_BLEND ${sha(result)}\n`;
}

it("passes quoted names only as private data and isolates the environment", async () => {
  vi.stubEnv("PYTHONPATH", "private");
  const { execution, spawn } = fixture(async (job) => {
    const data = await readFile(join(job.cwd, "plan.json"));
    if (
      job.argv.at(-1) !== sha(data) ||
      planSchema.parse(JSON.parse(data.toString())).parts[0]?.name !== name
    )
      throw new TypeError();
    return output(job);
  });
  const result = await convert(plan, execution, signal);
  expect(result).toEqual({ version: "4.5.18", bytes, distances: [0], deviations: [] });
  const job = spawn.mock.calls[0]?.[0];
  expect(job?.argv.join(" ")).not.toContain(name);
  expect(job?.env).toMatchObject({ PYTHONPATH: undefined, HOME: job?.cwd, BLENDER_USER_RESOURCES: job?.cwd });
  expect(await readdir(root)).toEqual([]);
});

it("accepts deviations only on editable parts", async () => {
  const editable = planSchema.parse({
    ...plan,
    parts: [{ ...part, modifiers: [{ op: "mirror", axis: "x" }] }],
  });
  const deviation = { deviations: [id], distances: [null] };
  const { execution } = fixture((job) => output(job, deviation));
  await expect(convert(editable, execution, signal)).resolves.toMatchObject(deviation);
});

it.each([
  { script: "/private" },
  { uri: "file:///private" },
  { base: { ...mesh, faces: [[0, 1, 3]] } },
  { modifiers: [{ op: "unknown" }] },
])("rejects invalid plan data before launch: %j", async (patch) => {
  const { execution, spawn } = fixture(output);
  const raw = Object.assign({}, plan, { parts: [{ ...part, ...patch }] });
  await expect(convert(raw, execution, signal)).rejects.toMatchObject({ code: "INPUT" });
  expect(spawn).not.toHaveBeenCalled();
});

it.each([
  { input: "0".repeat(64) },
  { output: "0".repeat(64) },
  { version: "bad" },
  { distances: [] },
  { distances: [-1] },
  { distances: [null] },
  { deviations: [id] },
  { deviations: [id], distances: [null] },
  { extra: true },
])("rejects inconsistent reports: %j", async (patch) => {
  const { execution } = fixture((job) => output(job, patch));
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "VERIFY" });
  expect(await readdir(root)).toEqual([]);
});

it.each([0, 2])("requires one unique stdout receipt, got %i", async (count) => {
  const { execution } = fixture(async (job) => (await output(job)).repeat(count));
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "VERIFY" });
});

it("rejects a non-project even with matching digests", async () => {
  const { execution } = fixture((job) => output(job, {}, Buffer.alloc(128)));
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "VERIFY" });
});
it.each(["result.json", "output.blend"])("detects replacement of %s after verification", async (filename) => {
  const { execution } = fixture(async (job) => {
    const receipt = await output(job);
    await writeFile(
      join(job.cwd, filename),
      filename === "result.json" ? "{}" : Buffer.concat([bytes, bytes]),
    );
    return receipt;
  });
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "VERIFY" });
});

it.each(["hard", "symbolic"])("rejects %s links without touching the original", async (mode) => {
  const target = join(root, "original");
  await writeFile(target, bytes);
  const { execution } = fixture(async (job) => {
    const receipt = await output(job);
    const alias = join(job.cwd, "output.blend");
    await rm(alias);
    await (mode === "hard" ? link : symlink)(target, alias);
    return receipt;
  });
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "VERIFY" });
  expect(await readFile(target)).toEqual(bytes);
});

it.each(["result.json", "output.blend"])("bounds %s before reading", async (filename) => {
  const { execution } = fixture(async (job) => {
    const receipt = await output(job);
    await truncate(join(job.cwd, filename), 32 * 1024 * 1024 + 1);
    return receipt;
  });
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "LIMIT" });
});

it.each(["timeout", "abort"])("joins a stalled job before cleanup on %s", async (mode) => {
  const cancel = new AbortController();
  const deadline = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  const { execution, terminate, waitForExit } = fixture(async () => {
    (mode === "timeout" ? deadline : cancel).abort(root);
    return new Promise<string>(() => {});
  });
  await expect(convert(plan, execution, cancel.signal)).rejects.toMatchObject({
    code: mode === "timeout" ? "LIMIT" : "PROCESS",
  });
  expect(terminate).toHaveBeenCalledBefore(waitForExit);
  expect(await readdir(root)).toEqual([]);
});

it.each([1, null, 0])("requires successful exit and confirmed join (code %s)", async (code) => {
  const { execution, waitForExit } = fixture(output, code, code !== 0);
  await expect(convert(plan, execution, signal)).rejects.toMatchObject({ code: "PROCESS" });
  expect(waitForExit).toHaveBeenCalledOnce();
  expect(await readdir(root)).toEqual([]);
});

it("fails closed on concurrent execution", async () => {
  const { execution, spawn } = fixture(output);
  const jobs = await Promise.allSettled([convert(plan, execution, signal), convert(plan, execution, signal)]);
  expect(jobs).toMatchObject([{ status: "fulfilled" }, { status: "rejected", reason: { code: "LIMIT" } }]);
  expect(spawn).toHaveBeenCalledOnce();
});

it("redacts spawn refusal", async () => {
  const { execution, spawn } = fixture(output);
  spawn.mockImplementation(() => {
    throw new TypeError(root);
  });
  await expect(convert(plan, execution, signal)).rejects.toThrow(expect.not.stringContaining(root));
  expect(await readdir(root)).toEqual([]);
});

it.each(["./blender", "blender", process.execPath])(
  "refuses implicit or unrelated executables: %s",
  async (path) => {
    await expect(local(path, signal)).rejects.toMatchObject({ code: "PROCESS" });
  },
);

it.skipIf(process.platform === "win32").each(["stdout", "stderr"])(
  "stops a real local child flooding %s",
  async (stream) => {
    await writeFile(
      executable,
      `#!${process.execPath}\nprocess.${stream}.write('x'.repeat(65536));setInterval(()=>{},1000);`,
      { mode: 0o700 },
    );
    const execution = await local(executable, signal);
    await expect(convert(plan, { ...execution, root }, signal)).rejects.toMatchObject({ code: "LIMIT" });
    expect(await readdir(root)).toEqual(["blender"]);
  },
);
