import { loadSculta } from "sculta-3d";
import { expect, it } from "vitest";
import { check } from "../src/engine/check.js";
import {
  type Change,
  type Command,
  capabilities,
  changeSchema,
  commandSchema,
  probe,
  run,
} from "../src/engine/index.js";

const entry = import.meta.resolve("sculta-3d");
const signal = new AbortController().signal;

it("probes the installed Sculta module with its own WASM", async () => {
  await expect(probe(entry, signal)).resolves.toBeUndefined();
});

it("reports native capabilities independently of FBX conversion", async () => {
  const supported = ["glb", "obj", "stl", "step", "stp", "3mf", "svg", "png"];
  await expect(capabilities(entry, signal)).resolves.toEqual({ scene: supported, part: supported });
});

it("keeps working formats available when optional scene and part support differ", async () => {
  const session = (await loadSculta()).createSession();
  try {
    const scene = session.exportSceneBytes.bind(session);
    const part = session.exportBytes.bind(session);
    session.exportSceneBytes = (format) => {
      if (format === "obj") throw new RangeError("unsupported");
      return scene(format);
    };
    session.exportBytes = (format, options) => (format === "svg" ? new Uint8Array() : part(format, options));
    const result = check(session, true);
    expect(result.parts).toEqual([]);
    expect(result.capabilities.scene).toContain("svg");
    expect(result.capabilities.scene).not.toContain("obj");
    expect(result.capabilities.part).toContain("obj");
    expect(result.capabilities.part).not.toContain("svg");
  } finally {
    session.free();
  }
});

it("still requires baseline part support at startup", async () => {
  const session = (await loadSculta()).createSession();
  try {
    const part = session.exportBytes.bind(session);
    session.exportBytes = (format, options) => (format === "step" ? new Uint8Array() : part(format, options));
    expect(() => check(session)).toThrow(/step/);
  } finally {
    session.free();
  }
});

const base: Change = { kind: "eval", code: "base=box(4,2,1)", unit: "mm" };
const taller: Change = { kind: "eval", code: "base=base|scale(1,1,3)" };
const part: Command = { kind: "inspect", action: "part", part: "base" };
function model(command: Command, history: readonly Change[] = []) {
  return run(entry, { command, history }, signal);
}

it("replays units and named geometry for incremental edits", async () => {
  const result = await model(part, [base, taller]);
  expect(result.empty).toBe(false);
  expect(result.summary).toContain("unit=mm");
  expect(result.summary).toContain("WT=ok");
  expect(result.summary).toContain("size=[4.00,2.00,3.00]");
});

it("rejects an unavailable runtime with repair guidance", async () => {
  const missing = new URL("./missing.mjs", entry);
  await expect(probe(missing.href, signal)).rejects.toThrow(/reinstall/i);
});

it("cancels a worker in flight", async () => {
  const controller = new AbortController();
  const pending = probe(entry, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

it("honors a shorter host deadline", async () => {
  await expect(probe(entry, AbortSignal.timeout(0))).rejects.toMatchObject({ name: "TimeoutError" });
});

it.each([
  { kind: "eval", code: "a=box(1,1,1)", strict: false },
  { kind: "eval", code: "a".repeat(65537) },
  { kind: "inspect", action: "part" },
  { kind: "tx", action: "reset", tag: "x" },
  { kind: "export", format: "glb", path: "output.glb" },
  { kind: "export", format: "fbx" },
])("rejects invalid command $kind at the boundary", (command) => {
  expect(commandSchema.safeParse(command).success).toBe(false);
});

it("excludes export commands from replay", () => {
  expect(changeSchema.safeParse({ kind: "export", format: "glb" }).success).toBe(false);
});

it("returns the language reference on an empty scene", async () => {
  const result = await model({ kind: "inspect", action: "spec" });
  expect(result.summary).toContain("box");
  expect(result.empty).toBe(true);
});

it("reports geometry for a successful change", async () => {
  const result = await model(taller, [base]);
  expect(result.summary).toContain("vol=24.000");
  expect(result.parts).toEqual(["base"]);
  expect(result.bytes).toBeUndefined();
});

it.each([
  ["base=box(", /line 1/],
  ["base=base|cut(box(4,2,1))", /invariant violation/],
  ['x=load("part.glb")', /filesystem import disabled/],
] as const)("rejects unsafe or invalid geometry: %s", async (code, diagnostic) => {
  await expect(model({ kind: "eval", code }, [base])).rejects.toThrow(diagnostic);
});

it("replays a named checkpoint after multiple changes", async () => {
  const history = [
    base,
    { kind: "tx", action: "checkpoint", tag: "v1" },
    taller,
    taller,
    { kind: "tx", action: "rollback", tag: "v1" },
  ] as const;
  const result = await model(part, history);
  expect(result.summary).toContain("size=[4.00,2.00,1.00]");
});

it("undoes only the last change", async () => {
  const result = await model(part, [base, taller, taller, { kind: "tx", action: "undo" }]);
  expect(result.summary).toContain("size=[4.00,2.00,3.00]");
});

it("isolates reset from a concurrent scene with the same part name", async () => {
  const [cleared, other] = await Promise.all([
    model({ kind: "tx", action: "reset" }, [base]),
    model({ kind: "inspect", action: "scene" }, [base, taller]),
  ]);
  expect(cleared.empty).toBe(true);
  expect(cleared.parts).toEqual([]);
  expect(other.parts).toEqual(["base"]);
  expect(other.summary).toContain("size=[4.00,2.00,3.00]");
});

it("reports lint for committed geometry", async () => {
  const result = await model({ kind: "inspect", action: "lint" }, [base]);
  expect(result.summary).toContain("0 findings");
});

it("rejects exporting an empty scene", async () => {
  await expect(model({ kind: "export", format: "glb" })).rejects.toThrow(/empty scene/);
});

it("never falls back to a whole scene for a missing part", async () => {
  await expect(model({ kind: "export", format: "svg", part: "missing" }, [base])).rejects.toThrow(/missing/);
});
