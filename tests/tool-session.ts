import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { probe } from "../src/engine/index.js";
import { findModel } from "../src/models.js";
import { Operations } from "../src/operations.js";
import { projection } from "../src/projection.js";
import { Scenes } from "../src/scenes.js";
import { registerTools, type Tool, type ToolContext } from "../src/tools.js";
import { Versions } from "../src/versions/index.js";
import { type Action, actionResult } from "../src/workspace-api.js";

export const signal = new AbortController().signal;
export const session = { id: "test-workspace" };
export async function setup(initial = projection.init(), blender?: import("../src/scenes.js").Converter) {
  const dir = await mkdtemp(join(tmpdir(), "multimodel-"));
  const versions = new Versions(dir, probe);
  let state = initial;
  const scenes = new Scenes(versions, { stateOf: () => state }, blender);
  const tools = new Map<string, Tool>();
  const publish = vi.fn<ToolContext["fs"]["writeBytes"]>().mockResolvedValue({ operation: "create" });
  const request = vi.fn(async () => "denied");
  const eventsOn = vi.fn();
  const ctx: ToolContext = {
    on: eventsOn,
    tools: {
      register(t) {
        tools.set(t.name, t);
        return () => tools.delete(t.name);
      },
    },
    get: () => ({ request }),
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
  const events: { type: string; data: unknown }[] = [];
  const send = (type: string, data: unknown) => {
    events.push({ type, data });
    state = projection.apply(state, { type, data });
    scenes.sync(session);
  };
  const agent = { session };
  const tool = (key: string) => {
    const def = tools.get(`sculta_${key}`);
    if (!def) throw new ReferenceError(key);
    return def;
  };
  const call = async (key: string, input: unknown, caller = agent, abort = signal) => {
    const def = tool(key);
    const callId = randomUUID();
    send("tool/call", { callId, name: def.name, arguments: JSON.stringify(input) });
    const message = { toolCallId: callId };
    try {
      const result = await def.execute(Object.freeze(input), { agent: caller, callId, signal: abort });
      const content = def.output.render(input, result);
      expect(JSON.parse(content[0]?.text ?? "")).toEqual(result);
      z.fromJSONSchema(JSON.parse(JSON.stringify(def.output.schema))).parse(result);
      send("tool/result", {
        message: { ...message, content },
        meta: def.output.presentationMeta?.(input, result),
      });
      return result;
    } catch (error) {
      const text = `Error: ${error instanceof Error ? error.message : error}`;
      send("tool/result", { message: { ...message, isError: true, content: [{ type: "text", text }] } });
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
  return {
    ctx,
    agent,
    call,
    create,
    events,
    eventsOn,
    model,
    panel,
    request,
    scenes,
    send,
    publish,
    tool,
    versions,
    state: () => state,
  };
}
