import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { probe } from "../src/engine/index.js";
import { projection, type Scene } from "../src/projection.js";
import { Scenes } from "../src/scenes.js";
import { registerTools, type Tool, type ToolContext } from "../src/tools.js";
import { Versions } from "../src/versions/index.js";

const session = { id: "session-a" };
const signal = new AbortController().signal;
const exec = { agent: { session }, signal, callId: "create" };
const start = { type: "tool/call", data: { callId: "create", name: "sculta_eval" } };
const busy = projection.apply(projection.init(), start);
const message = { toolCallId: "create" };
const shape = { kind: "eval", code: "base=box(4,2,1)" };
const end = {
  type: "tool/result",
  data: { message, meta: { sculta: { change: shape, revision: 1, version: "0.4.7", empty: false } } },
};
const created = projection.apply(busy, end);
it("uses the new default for first geometry after an empty checkpoint on a previous engine", async () => {
  const pending = projection.apply(projection.init(), {
    type: "tool/call",
    data: { callId: "create", name: "sculta_tx" },
  });
  const sculta = {
    change: { kind: "tx", action: "checkpoint", tag: "before" },
    revision: 1,
    version: "0.4.6",
    empty: true,
  };
  const prepared = projection.apply(pending, { type: "tool/result", data: { message, meta: { sculta } } });
  const { tool } = await setup(prepared);
  const first = await tool("sculta_eval").execute({ code: shape.code }, exec);
  expect(first).toMatchObject({ version: "0.4.7", revision: 2, empty: false });
});
async function setup(state: Scene) {
  const dir = await mkdtemp(join(tmpdir(), "sculta-test-"));
  const versions = new Versions(dir, probe);
  const scenes = new Scenes(versions, { stateOf: () => state });
  onTestFinished(async () => {
    scenes.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const tools = new Map<string, Tool>();
  const context: ToolContext = {
    on: vi.fn(),
    tools: {
      register(tool) {
        tools.set(tool.name, tool);
        return () => tools.delete(tool.name);
      },
    },
    fs: { resolve: vi.fn(), lstat: vi.fn(), writeBytes: vi.fn(), contains: vi.fn() },
    sandboxPolicy: { resolve: vi.fn() },
    get: () => undefined,
  };
  registerTools(context, scenes);
  function tool(name: string) {
    const t = tools.get(name);
    if (!t) throw new ReferenceError(name);
    return t;
  }
  return { scenes, tool };
}
it("does not commit or stay busy when a result fails without metadata", () => {
  const failure = {
    type: "tool/result",
    data: { message: { ...message, isError: true, content: [{ type: "text", text: "invalid" }] } },
  };
  const state = projection.apply(busy, failure);
  expect(state.view).toMatchObject({ models: [], serial: 0, error: "invalid" });
  expect(state.pending).toHaveLength(0);
});
it("replays exact geometry after checkpoint decoding into a fork", async () => {
  const fork = projection.stateSchema.parse(JSON.parse(JSON.stringify(created)));
  const { scenes } = await setup(fork);
  const selection = { modelId: "default", revision: 1 };
  const { glb } = await scenes.preview({ id: "fork" }, selection, signal);
  expect(Buffer.from(glb).subarray(0, 4).toString()).toBe("glTF");
  expect(glb).toEqual((await scenes.preview(session, selection, signal)).glb);
});
it.each(["sculta_export", "sculta_versions"])("does not replay side effects of %s", (name) => {
  const pending = projection.apply(created, { type: "tool/call", data: { name, callId: "other" } });
  const after = projection.apply(pending, {
    type: "tool/result",
    data: { message: { toolCallId: "other" } },
  });
  expect(after.models.map((m) => [m.records, m.files])).toEqual(
    created.models.map((m) => [m.records, m.files]),
  );
});
it("never substitutes the baseline for an unavailable pinned engine", async () => {
  const { scenes } = await setup({
    ...created,
    models: created.models.map((m) => ({ ...m, view: { ...m.view, version: "0.4.6" } })),
  });
  await expect(scenes.preview(session, { modelId: "default", revision: 1 }, signal)).rejects.toThrow(
    /0\.4\.6/,
  );
});
it("refuses to treat tool arguments as authority", async () => {
  const { tool } = await setup(created);
  await expect(
    tool("sculta_versions").execute({ action: "install", version: "0.4.6" }, exec),
  ).rejects.toThrow(/not authorized/);
});
it("rejects nonexistent preview revisions", async () => {
  const { scenes } = await setup(created);
  await expect(scenes.preview(session, { modelId: "default", revision: 2 }, signal)).rejects.toThrow(
    /revision/,
  );
});
it("projects only committed edits from actual tool output and omits the mesh", async () => {
  const { tool } = await setup(busy);
  const edit = tool("sculta_eval");
  const args = { code: shape.code };
  const result = await edit.execute(args, exec);
  const meta = edit.output.presentationMeta?.(args, result);
  const replay = projection.apply(busy, { type: "tool/result", data: { message, meta } });
  expect(replay.models[0]?.records[0]).toMatchObject({ ...end.data.meta.sculta, parts: ["base"] });
  expect(replay.view.models).toHaveLength(1);
  expect(result).not.toHaveProperty("bytes");
});
it("refuses caller-provided session selectors", async () => {
  const { tool } = await setup(created);
  await expect(
    tool("sculta_inspect").execute({ action: "scene", sessionId: "another" }, exec),
  ).rejects.toThrow();
});
it.each([
  ["sculta_models", { action: "list" }],
  ["sculta_versions", { action: "list" }],
  ["sculta_inspect", { action: "scene" }],
] as const)("preserves JSON metadata on %s read-only calls", async (key, args) => {
  const { tool } = await setup(created);
  const definition = tool(key);
  const value = await definition.execute(args, exec);
  const meta = definition.output.presentationMeta?.(args, value);
  expect(JSON.stringify(meta)).toBeDefined();
});
it("reconstructs missing legacy part names for the list tool", async () => {
  const { tool } = await setup(created);
  const result = await tool("sculta_models").execute({ action: "list" }, exec);
  expect(result).toMatchObject({ models: [{ parts: ["base"] }] });
});
it("copies an empty reset even when its former engine was removed", async () => {
  const tx = projection.apply(projection.init(), {
    type: "tool/call",
    data: { name: "sculta_tx", callId: "create" },
  });
  const state = projection.apply(tx, {
    type: "tool/result",
    data: {
      message,
      meta: {
        sculta: { revision: 1, version: "0.4.6", empty: true, change: { kind: "tx", action: "reset" } },
      },
    },
  });
  const { tool } = await setup(state);
  const args = { action: "duplicate", name: "fresh", modelId: "default", revision: 1 };
  const t = tool("sculta_models");
  const value = await t.execute(args, exec);
  const pending = projection.apply(state, {
    type: "tool/call",
    data: { name: "sculta_models", callId: exec.callId },
  });
  const next = projection.apply(pending, {
    type: "tool/result",
    data: { message, meta: t.output.presentationMeta?.(args, value) },
  });
  expect(next.view.models[1]).toMatchObject({ empty: true, version: null });
});
it("keeps panel command failures out of shared workspace feedback", () => {
  const commandId = "cmd-deadbeef-1";
  const pending = projection.apply(created, {
    type: "command/run",
    data: { commandId, source: { kind: "user" }, name: "sculta-workspace" },
  });
  const next = projection.apply(pending, {
    type: "command/done",
    data: { commandId, kind: "error", text: "conflict" },
  });
  expect(next.view.error).toBeNull();
});
