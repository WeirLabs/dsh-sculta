import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { setup } from "./tool-session.js";

afterEach(() => vi.unstubAllGlobals());

it("keeps queries and new models off the existing model's busy state", async () => {
  const { call, state, send } = await setup();
  await call("eval", { code: "base=box(1,2,3)" });
  const pending = (action: string, modelId: string) =>
    send("tool/call", {
      callId: action,
      name: "sculta_models",
      arguments: JSON.stringify({ action, modelId }),
    });
  pending("list", "");
  pending("history", "invalid");
  expect(state().pending).toEqual([]);
  pending("create", "default");
  expect(state().view.models[0]?.busy).toBe(false);
  send("tool/result", { message: { toolCallId: "create", isError: true } });
  await call("models", { action: "list", modelId: "", revision: 0, name: "" });
  await call("models", { action: "create", name: " Named ", modelId: "default", revision: 0, offset: 0 });
  expect(state().view).toMatchObject({
    serial: 2,
    models: [
      { modelId: "default", busy: false },
      { name: "Named", revision: 0 },
    ],
  });
});

it("accepts only the documented placeholders without stripping real selectors", async () => {
  const { call, request, publish, create } = await setup();
  const id = await create("First");
  await call("eval", { code: "base=box(1,2,3)", expectedRevision: 0 });
  await expect(
    call("inspect", { action: "spec", part: "", modelId: id, revision: 0 }),
  ).resolves.toMatchObject({ modelId: id, revision: 0, empty: true });
  await expect(call("eval", { code: "b=box(1,1,1)", expectedRevision: 0 })).rejects.toThrow();
  await call("models", { action: "create", name: "Second", modelId: "", revision: 0, offset: 0 });
  await expect(
    call("models", { action: "list", offset: 1, name: "", revision: 0, modelId: "" }),
  ).resolves.toMatchObject({ total: 2, models: [{ name: "Second" }] });
  await expect(call("versions", { action: "list", version: "" })).resolves.toMatchObject({
    current: "0.4.7",
  });
  for (const extra of [
    { offset: "0" },
    { offset: 1 },
    { revision: 1 },
    { revision: null },
    { modelId: id },
    { modelId: " " },
    { sessionId: "" },
  ]) {
    await expect(call("models", { action: "create", name: "Third", ...extra })).rejects.toThrow();
  }
  for (const key of ["eval", "models", "versions", "tx", "export", "inspect"]) {
    await expect(call(key, { action: "list", sessionId: "elsewhere" })).rejects.toThrow();
  }
  await expect(call("versions", { action: "check", version: "latest" })).rejects.toThrow();
  await expect(call("inspect", { action: "scene", part: "", modelId: id })).rejects.toThrow();
  await expect(call("inspect", { action: "spec", modelId: "default" })).rejects.toThrow();
  await expect(call("models", { action: "list" })).resolves.toMatchObject({ total: 2 });
  expect(request).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it("never reinterprets invalid queries as write actions", async () => {
  const { call, request, publish } = await setup();
  for (const action of ["list", "history", "exports"]) {
    const result = call("models", { action, offset: -1, revision: 2 });
    await expect(result).rejects.toThrow(`sculta_models(${action})`);
    await expect(result).rejects.toThrow(/offset/);
    await expect(result).rejects.toThrow(/revision/);
    await expect(result).rejects.not.toThrow(/discriminator|delete/);
  }
  for (const input of [{}, { action: "export" }, { action: "constructor" }]) {
    await expect(call("models", input)).rejects.toThrow(/list.*history.*exports.*sculta_export/s);
  }
  expect(request).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

const actions = {
  models: ["list", "create", "rename", "duplicate", "delete", "history", "exports"],
  inspect: ["spec", "scene", "part", "lint"],
  versions: ["list", "check", "install", "update", "switch", "remove"],
  tx: ["checkpoint", "rollback", "undo", "reset"],
};

it("explains when parameters apply on the model-facing declarations", async () => {
  const { tool } = await setup();
  const describe = (key: string, field: string) =>
    z.object({ description: z.string() }).parse(tool(key).parameters.properties[field]).description;
  expect(describe("models", "action")).toContain("create(name)");
  expect(describe("models", "action")).toContain("duplicate(modelId,name,revision)");
  expect(describe("models", "offset")).toContain("20");
  expect(describe("inspect", "action")).toContain("part(part");
  expect(describe("eval", "modelId")).toMatch(/multiple/);
  expect(describe("tx", "action")).toMatch(/checkpoint\(tag\?/);
  expect(describe("versions", "version")).toMatch(/exact/i);
  expect(describe("export", "part")).toMatch(/omit/i);
});

it("keeps all original actions and their minimal inputs usable", async () => {
  const { call, tool, request, publish } = await setup();
  const fetch = vi.fn(async () => Response.json({ name: "sculta-3d", versions: {} }));
  vi.stubGlobal("fetch", fetch);
  for (const [key, values] of Object.entries(actions)) {
    const { action } = z
      .object({ action: z.object({ enum: z.array(z.string()) }) })
      .parse(tool(key).parameters.properties);
    expect(action.enum.sort()).toEqual([...values].sort());
    await expect(call(key, {})).rejects.toThrow();
  }
  const run = (key: string, input: object) => {
    z.fromJSONSchema(JSON.parse(JSON.stringify(tool(key).parameters))).parse(input);
    return call(key, input);
  };
  await expect(run("models", { action: "list" })).resolves.toEqual({ total: 0, models: [] });
  const { modelId } = z
    .object({ modelId: z.string() })
    .parse(await run("models", { action: "create", name: "A" }));
  await run("models", { action: "rename", name: "B", modelId });
  await run("eval", { code: "base=box(4,2,1)" });
  for (const action of ["scene", "lint", "spec"]) await run("inspect", { action });
  await run("inspect", { action: "part", part: "base" });
  await run("export", { path: "model.obj", format: "obj" });
  expect(publish).toHaveBeenCalledOnce();
  for (const action of ["exports", "history"]) await run("models", { action });
  await run("tx", { action: "checkpoint" });
  await run("eval", { code: "extra=box(1,2,3)" });
  await run("tx", { action: "undo" });
  await run("tx", { action: "rollback" });
  await run("tx", { action: "reset" });
  await run("models", { action: "duplicate", modelId, name: "C", revision: 1 });
  await expect(run("models", { action: "delete", modelId, name: "B", revision: 6 })).rejects.toThrow(
    /authorized/,
  );
  await run("versions", { action: "list" });
  await run("versions", { action: "check" });
  for (const action of ["install", "switch", "remove", "update"]) {
    const args = action === "update" ? { action } : { action, version: "0.4.7" };
    await expect(run("versions", args)).rejects.toThrow(/authorized/);
  }
  expect(request).toHaveBeenCalledTimes(5);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  ["models", { action: "create" }],
  ["models", { action: "rename", name: "A" }],
  ["models", { action: "duplicate", modelId: "default", name: "B" }],
  ["models", { action: "delete", modelId: "default", revision: 0 }],
  ["models", { action: "history", offset: -1 }],
  ["models", { action: "exports", offset: 0.5 }],
  ["inspect", { action: "part" }],
  ["inspect", { action: "lint", part: "base" }],
  ["tx", { action: "undo", tag: "T" }],
  ["tx", { action: "reset", tag: "T" }],
  ["eval", { code: " " }],
  ["export", { format: "glb", path: "a.glb", part: "" }],
  ["versions", { action: "install" }],
  ["versions", { action: "switch", version: "latest" }],
  ["versions", { action: "remove", version: "0.5.0" }],
] as const)("rejects adjacent invalid %s request %j before any approval or write", async (key, input) => {
  const { call, state, request, publish } = await setup();
  await expect(call(key, input)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(state().view.serial).toBe(0);
});
