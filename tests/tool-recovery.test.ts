import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { projection } from "../src/projection.js";
import { setup } from "./tool-session.js";

const creates = Array.from({ length: 14 }, (_, i) => ({
  action: "create",
  name: `Sample ${i + 1}`,
  modelId: "default",
  revision: 0,
  offset: 0,
}));
const specs = [
  { action: "spec", modelId: "", part: "", revision: 0 },
  ...[0, 0, 0, 1, 2, 3, 4, 5, 6].map((revision) => ({
    action: "spec",
    modelId: "default",
    part: "",
    revision,
  })),
  { action: "spec", modelId: "default", part: "spec", revision: 0 },
];
const list = { action: "list", name: "", modelId: "", offset: 0, revision: 0 };
const versions = { action: "list", version: "latest" };
const edit = { modelId: "default", code: "help", expectedRevision: 0, unit: "mm" };

afterEach(() => vi.unstubAllGlobals());

it("builds a first part offline in four calls and can inspect it after reopening", async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Offline");
  });
  const { call, events } = await setup();
  await expect(call("list", {})).resolves.toEqual({ total: 0, models: [] });
  await expect(call("spec", {})).resolves.toMatchObject({ summary: expect.stringContaining("box") });
  const { modelId } = z
    .object({ modelId: z.string(), revision: z.literal(0) })
    .parse(await call("create", { name: "A" }));
  await expect(call("eval", { code: "base = box(4, 2, 1)", modelId })).resolves.toMatchObject({
    revision: 1,
    parts: ["base"],
  });
  const page = await call("list", {});
  expect(page).toMatchObject({ total: 1, models: [{ modelId, name: "A", revision: 1, parts: ["base"] }] });
  const restored = await setup(events.reduce(projection.apply, projection.init()));
  await expect(restored.call("list", {})).resolves.toEqual(page);
  await expect(restored.call("inspect", { action: "part", modelId, part: "base" })).resolves.toMatchObject({
    summary: expect.stringContaining("size=[4.00,2.00,1.00]"),
  });
});

it.each([
  ...creates.map((input) => ({ key: "models", input })),
  ...specs.map((input) => ({ key: "inspect", input })),
  { key: "models", input: list },
  { key: "versions", input: versions },
  { key: "eval", input: edit },
])("replays full-field request $key %#", async ({ key, input }) => {
  const { call, state, tool } = await setup();
  z.fromJSONSchema(JSON.parse(JSON.stringify(tool(key).parameters))).parse(input);
  const network = vi.fn(() => {
    throw new Error("offline");
  });
  vi.stubGlobal("fetch", network);
  if (key === "inspect" || key === "eval") {
    const failure = await call(key, input).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    const message = z.instanceof(Error).parse(failure).message;
    if (key === "inspect") {
      const [, next, args] = /sculta_(spec)\((\{\})\)/.exec(message) ?? [];
      if (!next || !args) throw new Error("Missing default reference suggestion");
      await expect(call(next, JSON.parse(args))).resolves.toMatchObject({
        version: "0.4.7",
        summary: expect.stringContaining("box"),
      });
    } else {
      expect(message).toMatch(/SCULTA_MODEL_NOT_FOUND.*modelId/s);
      expect(message).toContain("sculta_list({})");
      expect(message).not.toContain("help");
    }
  } else if (key === "versions") {
    await expect(call(key, input)).resolves.toMatchObject({ current: "0.4.7", installed: ["0.4.7"] });
  } else if ("name" in input && input.action === "create") {
    const result = await call(key, input);
    expect(result).toMatchObject({ modelId: expect.any(String), revision: 0 });
    expect(state().view).toMatchObject({ serial: 1, models: [{ name: input.name, empty: true }] });
  } else {
    await expect(call(key, input)).resolves.toEqual({ total: 0, models: [] });
  }
  expect(network).not.toHaveBeenCalled();
  if (!("action" in input && input.action === "create"))
    expect(state().view).toMatchObject({ models: [], serial: 0 });
  expect(state().pending).toEqual([]);
});
