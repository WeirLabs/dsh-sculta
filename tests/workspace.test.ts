import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { probe } from "../src/engine/index.js";
import { findModel, snapshot } from "../src/models.js";
import { Operations } from "../src/operations.js";
import { projection } from "../src/projection.js";
import { pages, Scenes } from "../src/scenes.js";
import { registerTools, type Tool, type ToolContext } from "../src/tools.js";
import { Versions } from "../src/versions/index.js";
import { type Action, actionResult } from "../src/workspace-api.js";

const signal = new AbortController().signal;
const session = { id: "test-workspace" };
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "multimodel-"));
  const versions = new Versions(dir, probe);
  let state = projection.init();
  const scenes = new Scenes(versions, { stateOf: () => state });
  const tools = new Map<string, Tool>();
  const publish = vi.fn<ToolContext["fs"]["writeBytes"]>().mockResolvedValue({ operation: "create" });
  const ctx: ToolContext = {
    tools: {
      register(t) {
        tools.set(t.name, t);
        return () => tools.delete(t.name);
      },
    },
    get: () => undefined,
    fs: {
      resolve: async (path) => ({ targetKey: path, displayPath: path }),
      lstat: async () => undefined,
      contains: () => true,
      writeBytes: publish,
    },
    sandboxPolicy: { resolve: () => ({ mode: "workspace-write", workspaceRoot: dir }) },
  };
  registerTools(ctx, scenes);
  onTestFinished(async () => {
    scenes.close(session);
    scenes.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const send = (type: string, data: unknown) => {
    state = projection.apply(state, { type, data });
    scenes.sync(session);
  };
  const call = async (key: string, input: unknown) => {
    const name = `sculta_${key}`;
    const def = tools.get(name);
    if (!def) throw new ReferenceError(name);
    const callId = randomUUID();
    send("tool/call", { callId, name, arguments: JSON.stringify(input) });
    const message = { toolCallId: callId };
    try {
      const result = await def.execute(input, { agent: { session }, callId, signal });
      send("tool/result", { message, meta: def.output.presentationMeta?.(input, result) });
      return result;
    } catch (error) {
      send("tool/result", { message: { ...message, isError: true } });
      throw error;
    }
  };
  let count = 0;
  const panel = async (action: Action) =>
    scenes.schedule(session, { signal }, async (joined) => {
      const id = `cmd-12345678-${++count}`;
      send("command/run", { commandId: id, name: "sculta-workspace", source: { kind: "user" } });
      const { response, event } = await new Operations(ctx, scenes).perform(
        { session, signal: joined },
        action,
      );
      send("command/done", { commandId: id, kind: "success", text: JSON.stringify({ workspace: 1, event }) });
      return response.modelId;
    });
  const create = async (name: string) =>
    actionResult.parse(await call("models", { action: "create", name })).modelId;
  const model = (id: string) => findModel(state.models, id);
  return { call, create, model, panel, scenes, send, publish, versions, state: () => state };
}
const shape = { code: "base=box(4,2,1)", unit: "mm" };
it("keeps two named parts and checkpoint tags independent across model resets", async () => {
  const { call, create, model } = await setup();
  const a = await create("A"),
    b = await create("B");
  for (const id of [a, b]) {
    await call("eval", { ...shape, modelId: id });
    await call("tx", { modelId: id, action: "checkpoint", tag: "first" });
  }
  await call("tx", { modelId: b, action: "reset" });
  expect(model(b).view.empty).toBe(true);
  expect(model(a).view).toMatchObject({ parts: ["base"], revision: 2 });
});
it.each(["", "  ", "A", " A "])("rejects a blank or duplicate name %j", async (name) => {
  const { create } = await setup();
  await create("A");
  await expect(create(name)).rejects.toThrow();
});
it("rejects omitted targets when there are multiple models", async () => {
  const { create, call } = await setup();
  await create("A");
  await create("B");
  await expect(call("eval", shape)).rejects.toThrow(/modelId/);
});
it("rejects deletion without affirmative authorization", async () => {
  const { create, call, model } = await setup();
  const modelId = await create("A");
  await expect(call("models", { action: "delete", modelId, name: "A", revision: 0 })).rejects.toThrow(
    /authorized/,
  );
  expect(model(modelId).view.name).toBe("A");
});
it("does not revive a deleted model when a name is reused", async () => {
  const { create, call, panel } = await setup();
  const modelId = await create("A");
  await panel({ action: "delete", modelId, revision: 0, name: "A" });
  await expect(call("eval", shape)).rejects.toThrow();
  expect(await create("A")).not.toBe(modelId);
  await expect(call("eval", { ...shape, modelId })).rejects.toThrow();
});
it("copies a historical snapshot independently of source deletion", async () => {
  const { create, call, panel, model } = await setup();
  const a = await create("A");
  await call("eval", shape);
  await call("tx", { action: "checkpoint", tag: "old" });
  await call("eval", { code: "base=box(7,2,1)" });
  const c = await panel({ action: "duplicate", modelId: a, revision: 2, name: "copy" });
  await panel({ action: "delete", modelId: a, name: "A", revision: 3 });
  expect(pages(model(c), 0)).toMatchObject({ totalHistory: 1, totalExports: 0 });
  await expect(call("tx", { modelId: c, action: "undo" })).rejects.toThrow(/before/);
  await expect(call("tx", { modelId: c, action: "rollback", tag: "old" })).rejects.toThrow(/before/);
  const value = await call("inspect", { action: "part", part: "base", modelId: c });
  expect(value).toMatchObject({ summary: expect.stringContaining("size=[4.00,2.00,1.00]") });
});
it("records only published revisions from panel and tool after recovery", async () => {
  const { create, call, panel, publish, state } = await setup();
  const a = await create("A");
  await call("eval", shape);
  await call("eval", { code: "base=box(7,2,1)" });
  const b = await create("B");
  await call("eval", { modelId: b, code: "base=box(1,1,1)" });
  const file = { modelId: a, revision: 1, format: "obj", path: "first.obj" } as const;
  await call("export", file);
  await panel({ ...file, path: "second.obj", action: "export" });
  const restored = projection.stateSchema.parse(JSON.parse(JSON.stringify(state())));
  expect(findModel(restored.models, a).files.map((f) => [f.path, f.revision])).toEqual([
    ["first.obj", 1],
    ["second.obj", 1],
  ]);
  expect(findModel(restored.models, b).files).toHaveLength(0);
  expect(publish).toHaveBeenCalledTimes(2);
});
it("orders a panel delete before an export admitted later", async () => {
  const { create, call, panel, publish } = await setup();
  const modelId = await create("A");
  await call("eval", shape);
  const result = await Promise.allSettled([
    panel({ action: "delete", modelId, revision: 1, name: "A" }),
    call("export", { modelId, path: "later.glb", format: "glb" }),
  ]);
  expect(result.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(publish).not.toHaveBeenCalled();
});
it("rejects a second optimistic edit instead of losing a success", async () => {
  const { create, call, model } = await setup();
  const modelId = await create("A");
  const op = { modelId, ...shape, expectedRevision: 0 };
  const responses = await Promise.allSettled([call("eval", op), call("eval", op)]);
  expect(responses.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
  expect(model(modelId).view.revision).toBe(1);
});
it("prevents unapproved FBX execution or caller-provided executable paths", async () => {
  const { call, publish } = await setup();
  await call("eval", shape);
  const file = { format: "fbx", path: "test.fbx" };
  await expect(call("export", file)).rejects.toThrow(/authorized/);
  await expect(call("export", { ...file, executable: "arbitrary" })).rejects.toThrow();
  expect(publish).not.toHaveBeenCalled();
});
const { SCULTA_LIVE } = process.env;
it.runIf(SCULTA_LIVE === "1")(
  "protects both active engines and permits removal after model reset",
  async () => {
    const { create, call, model, versions, scenes } = await setup();
    const a = await create("A");
    await call("eval", shape);
    const b = await create("B");
    await call("tx", { action: "checkpoint", modelId: b });
    const version = "0.4.6";
    await versions.perform({ action: "install", version }, signal);
    await versions.perform({ action: "switch", version }, signal);
    await call("eval", { ...shape, modelId: b });
    await versions.perform({ action: "switch", version: "0.4.7" }, signal);
    await expect(versions.perform({ action: "remove", version }, signal)).rejects.toThrow(/in use/);
    await call("tx", { action: "reset", modelId: b });
    await versions.perform({ action: "remove", version }, signal);
    expect(snapshot(model(a), 1).version).toBe("0.4.7");
    await expect(scenes.preview(session, { modelId: b, revision: 2 }, signal)).rejects.toThrow(/0\.4\.6/);
  },
  60000,
);
