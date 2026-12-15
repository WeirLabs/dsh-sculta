import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Blender, type BlenderContext } from "../src/blender/index.js";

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
  await writeFile(path, "changed");
  const spawn = vi.spyOn(service, "spawn");
  await expect(blender.convert(input, signal)).rejects.toThrow(/changed/);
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
    await expect(blender.convert(input, cancel.signal)).rejects.toThrow(error[mode]);
    expect(await readdir(root)).toEqual(["blender", "blender.json"]);
    expect(waitForExit).toHaveBeenCalledTimes(mode === "denied" ? 0 : 1);
    expect(terminate).toHaveBeenCalledTimes(mode === "denied" ? 0 : 1);
  },
);
