import { expect, it } from "vitest";
import { z } from "zod";
import { projection } from "../src/projection.js";
import { setup, signal } from "./tool-session.js";

it("creates once across both entry points, edits by ID, and reopens the committed prefix", async () => {
  const { call, create, events, state, tool } = await setup();
  expect(tool("create").parameters.required).toEqual(["name"]);
  for (const args of [{}, { name: "  " }, { name: "A", modelId: "default" }, { name: "A", action: "create" }])
    await expect(call("create", args)).rejects.toThrow();
  const { modelId } = z
    .object({ modelId: z.string(), revision: z.literal(0) })
    .parse(await call("create", { name: "   A   " }));
  await expect(call("eval", { modelId, code: "base = box(4, 2, 1)" })).resolves.toMatchObject({
    revision: 1,
    parts: ["base"],
  });
  await expect(create("A")).rejects.toThrow();
  const other = await create("Other");
  await expect(call("create", { name: "Other" })).rejects.toThrow();
  await expect(call("create", { name: "B", modelId: other })).rejects.toThrow();
  const both = await Promise.allSettled([call("create", { name: "B" }), create("B")]);
  expect(both.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
  expect(state().view).toMatchObject({
    serial: 4,
    models: [{ modelId, name: "A", revision: 1, parts: ["base"] }, { name: "Other" }, { name: "B" }],
  });
  expect(events.reduce(projection.apply, projection.init())).toEqual(state());
});

it("restores only a successful matching creation and ignores late or mismatched receipts", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const start = {
    type: "tool/call",
    data: { name: "sculta_create", callId: "new", arguments: '{"name":"A"}' },
  };
  const result = (kind: string, isError = false) => ({
    type: "tool/result",
    data: {
      message: { toolCallId: "new", isError },
      meta: { workspace: 1, event: { kind, modelId: id, name: "A" } },
    },
  });
  const pending = projection.apply(projection.init(), start);
  const created = projection.apply(pending, result("create"));
  expect(created.view).toMatchObject({ serial: 1, models: [{ name: "A", modelId: id, revision: 0 }] });
  expect(projection.stateVersion).toBeGreaterThan(5);
  expect(projection.apply(created, result("create"))).toBe(created);
  expect(projection.apply(pending, result("create", true))).toMatchObject({ models: [], pending: [] });
  const cancelled = projection.apply(pending, { type: "turn/end", data: {} });
  expect(projection.apply(cancelled, result("create"))).toEqual(cancelled);
  const fork = projection.stateSchema.parse(JSON.parse(JSON.stringify(created)));
  const renamed = projection.apply(projection.apply(fork, start), result("rename"));
  expect(renamed.view.serial).toBe(1);
  expect(renamed.pending).toEqual([]);
  const wrong = projection.apply(pending, {
    type: "tool/result",
    data: { message: { toolCallId: "other" }, meta: result("create").data.meta },
  });
  expect(wrong).toBe(pending);
});

it("lists the first page, leaving pagination to the original list operation", async () => {
  const { call, tool, create, state } = await setup();
  expect(tool("list").description).toMatch(/sculta_models.*offset/);
  await expect(call("list", {})).resolves.toEqual({ total: 0, models: [] });
  for (let i = 1; i <= 21; i++) {
    await create(`A${i}`);
    if (i === 1 || i === 21)
      await expect(call("list", {})).resolves.toEqual(await call("models", { action: "list" }));
  }
  const before = state();
  const result = z.object({ models: z.array(z.unknown()), total: z.number() }).parse(await call("list", {}));
  expect(result.total).toBe(21);
  expect(result.models).toHaveLength(20);
  await expect(call("list", { offset: 20 })).rejects.toThrow();
  await expect(call("models", { action: "list", offset: 20 })).resolves.toMatchObject({
    models: [{ name: "A21" }],
  });
  expect(state()).toBe(before);
});

it("gets the default syntax without selecting a scene, including after deletion", async () => {
  const { call, tool, create, panel, state, versions } = await setup();
  expect(tool("spec").parameters).toMatchObject({
    properties: {},
    required: [],
    additionalProperties: false,
  });
  const expected = { version: "0.4.7", summary: expect.stringContaining("box") };
  await expect(call("spec", {})).resolves.toEqual(expected);
  expect(state().started).toBe(false);
  const a = await create("A"),
    b = await create("B");
  const before = state();
  await expect(call("spec", {})).resolves.toEqual(expected);
  await expect(call("spec", { modelId: a })).rejects.toThrow();
  await expect(call("spec", {}, undefined, AbortSignal.abort())).rejects.toThrow();
  expect(state()).toBe(before);
  for (const [modelId, name] of [
    [a, "A"],
    [b, "B"],
  ] as const)
    await panel({ action: "delete", modelId, name, revision: 0 });
  await expect(call("spec", {})).resolves.toEqual(expected);
  expect(state().models).toEqual([]);
  expect((await versions.perform({ action: "list" }, signal)).inUse).toEqual([]);
});

it("does not substitute default syntax for a missing pinned engine", async () => {
  const { call, send, state } = await setup();
  send("tool/call", { name: "sculta_eval", callId: "pinned" });
  send("tool/result", {
    message: { toolCallId: "pinned" },
    meta: {
      sculta: { version: "0.4.6", empty: false, revision: 1, change: { kind: "eval", code: "b=box(1,2,3)" } },
    },
  });
  const before = projection.stateSchema.parse(state());
  await expect(call("spec", {})).resolves.toMatchObject({ version: "0.4.7" });
  await expect(call("inspect", { action: "spec", modelId: "default", revision: 1 })).rejects.toThrow(
    /0\.4\.6/,
  );
  expect(state()).toEqual(before);
});
