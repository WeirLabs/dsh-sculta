import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Blender, type BlenderContext } from "../src/blender/index.js";
import { blendPlan } from "../src/engine/index.js";
import { baseline } from "../src/versions/storage.js";

const signal = new AbortController().signal;
const input = Buffer.from("glTF");
let root: string;
let path: string;
let blender: Blender;
const service: NonNullable<BlenderContext["subprocess"]> = {
  async resolveExecutable(file) {
    return file;
  },
  spawn() {
    throw new TypeError("Unexpected spawn");
  },
};
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "sculta-blender-"));
  path = join(root, "blender");
  blender = new Blender(root, { subprocess: service });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("keeps Blender optional before configuration", async () => {
  const status = await blender.settings({ action: "status" }, signal);
  expect(status).toEqual({ ready: false, version: null, error: null });
});
it.each(["blender", "./blender", "/bin/sh"])("rejects %s before provider lookup", async (file) => {
  const lookup = vi.spyOn(service, "resolveExecutable");
  const result = await blender.settings({ action: "configure", path: file }, signal);
  expect(result.ready).toBe(false);
  expect(lookup).not.toHaveBeenCalled();
});
it("never discloses a missing executable path", async () => {
  const result = await blender.settings({ action: "configure", path }, signal);
  expect(result.error).toBeTruthy();
  expect(result.error).not.toContain(root);
});

async function configured() {
  const digest = createHash("sha256").update("trusted").digest("hex");
  await writeFile(path, "trusted");
  await writeFile(
    join(root, "blender.json"),
    JSON.stringify({ path, resolved: path, digest, version: "4.5.6" }),
  );
}
it("rejects an executable replaced since the probe", async () => {
  await configured();
  const identity = await blender.identity(signal, "fbx");
  await writeFile(path, "changed");
  const spawn = vi.spyOn(service, "spawn");
  await expect(blender.convert(input, identity, signal)).rejects.toThrow(/changed/);
  expect(spawn).not.toHaveBeenCalled();
});
it("removes persisted configuration on clear", async () => {
  await configured();
  await blender.settings({ action: "clear" }, signal);
  expect(await readdir(root)).toEqual(["blender"]);
});

it.each(["exit", "corrupt", "cancel", "timeout", "denied"] as const)(
  "joins and cleans up after %s",
  async (mode) => {
    await configured();
    const identity = await blender.identity(signal, "fbx");
    const cancel = new AbortController();
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    const waitForExit = vi.fn(async () => true);
    const terminate = vi.fn();
    vi.spyOn(service, "spawn").mockImplementation(({ cwd, signal: active }) => {
      if (mode === "denied") throw new TypeError(root);
      const done = async () => {
        expect(await readFile(join(cwd, "input.glb"))).toEqual(input);
        if (mode === "timeout") deadline.abort();
        if (mode === "cancel") cancel.abort();
        if (mode === "timeout" || mode === "cancel") expect(active.aborted).toBe(true);
        await writeFile(join(cwd, "output.fbx"), "glTF");
        return { exitCode: mode === "exit" ? 1 : 0 };
      };
      return {
        done: done(),
        waitForExit,
        terminate,
        collected: { stdout: { readFrom: () => ({ text: `SCULTA_FBX 4.5.6 ${"0".repeat(64)}` }) } },
      };
    });
    const error = {
      exit: /conversion failed/,
      corrupt: /Invalid Blender/,
      cancel: /abort/i,
      timeout: /timed out/,
      denied: /unavailable/,
    };
    await expect(blender.convert(input, identity, cancel.signal)).rejects.toThrow(error[mode]);
    expect(await readdir(root)).toEqual(["blender", "blender.json"]);
    expect(waitForExit).toHaveBeenCalledTimes(mode === "denied" ? 0 : 1);
    expect(terminate).toHaveBeenCalledTimes(mode === "denied" ? 0 : 1);
  },
);

it("keeps legacy trust limited to FBX without running a probe", async () => {
  await configured();
  const spawn = vi.spyOn(service, "spawn");
  const status = await blender.settings({ action: "status" }, signal);
  expect(status).toEqual({ ready: true, fbx: true, blend: false, version: "4.5.6", error: null });
  await expect(blender.identity(signal)).rejects.toThrow(/BLEND/);
  expect(spawn).not.toHaveBeenCalled();
});

function digest(bytes: Uint8Array | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

function blendOnly(version = "4.5.6") {
  return vi.spyOn(service, "spawn").mockImplementation(({ cwd, argv }) => {
    if (argv.at(-1) === "probe") throw new TypeError(root);
    const output = Buffer.from(`BLENDER-v405${"0".repeat(24)}ENDB${"0".repeat(20)}`);
    const report = JSON.stringify({
      input: argv.at(-1),
      output: digest(output),
      version,
      deviations: [],
      distances: [0],
    });
    return {
      done: Promise.all([
        writeFile(join(cwd, "output.blend"), output),
        writeFile(join(cwd, "result.json"), report),
      ]).then(() => ({ exitCode: 0 })),
      collected: { stdout: { readFrom: () => ({ text: `SCULTA_BLEND ${digest(report)}` }) } },
      terminate: vi.fn(),
      waitForExit: async () => true,
    };
  });
}

it("preserves BLEND when the static FBX probe is denied", async () => {
  await writeFile(path, "trusted");
  const spawn = blendOnly();
  const status = await blender.settings({ action: "configure", path }, signal);
  expect(status).toEqual({ ready: true, version: "4.5.6", fbx: false, blend: true, error: null });
  expect(await blender.settings({ action: "status" }, signal)).toEqual(status);
  await expect(blender.convert(input, await blender.identity(signal), signal)).rejects.toThrow(/FBX/);
  expect(spawn).toHaveBeenCalledTimes(2);
});

it("rejects an old identity after reconfiguring the same executable", async () => {
  await writeFile(path, "trusted");
  const spawn = blendOnly();
  const plan = await blendPlan(
    import.meta.resolve("sculta-3d"),
    { version: baseline, history: [{ kind: "eval", code: "a = box(1,1,1)" }] },
    signal,
  );
  await blender.settings({ action: "configure", path }, signal);
  const identity = await blender.identity(signal);
  await blender.settings({ action: "clear" }, signal);
  await blender.settings({ action: "configure", path }, signal);
  spawn.mockClear();
  await expect(blender.project(plan, identity, signal)).rejects.toThrow(/changed/);
  expect(spawn).not.toHaveBeenCalled();
});

it("rejects a changed version from a verified project receipt", async () => {
  await writeFile(path, "trusted");
  const spawn = blendOnly();
  await blender.settings({ action: "configure", path }, signal);
  const identity = await blender.identity(signal);
  spawn.mockRestore();
  blendOnly("4.5.7");
  const plan = await blendPlan(
    import.meta.resolve("sculta-3d"),
    { version: baseline, history: [{ kind: "eval", code: "a = box(1,1,1)" }] },
    signal,
  );
  await expect(blender.project(plan, identity, signal)).rejects.toThrow(/version changed/);
  expect(await readdir(root)).toEqual(["blender", "blender.json"]);
});
it("blocks a replacement FBX configuration with a fresh generation before spawning", async () => {
  await configured();
  const identity = await blender.identity(signal, "fbx");
  const spawn = vi.spyOn(service, "spawn");
  await blender.settings({ action: "clear" }, signal);
  await writeFile(
    join(root, "blender.json"),
    JSON.stringify({
      path,
      resolved: path,
      digest: digest("trusted"),
      version: "4.5.6",
      fbx: true,
      blend: false,
      generation: crypto.randomUUID(),
    }),
  );
  await expect(blender.convert(input, identity, signal)).rejects.toThrow(/changed/);
  expect(spawn).not.toHaveBeenCalled();
});
