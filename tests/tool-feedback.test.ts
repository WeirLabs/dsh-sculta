import { expect, it, vi } from "vitest";
import { z } from "zod";
import { setup } from "./tool-session.js";

async function failure(promise: Promise<unknown>) {
  const error = await promise.catch((cause: unknown) => cause);
  return z.instanceof(Error).parse(error).message;
}

it("never suggests dropping history, concurrency, part selection or approval safeguards", async () => {
  const { call, create, state, request } = await setup();
  const modelId = await create("A");
  await call("eval", { code: "a=box(1,2,3)" });
  for (const [key, args] of [
    ["eval", { code: "a=box(4,5,6)" }],
    ["tx", { action: "reset" }],
  ] as const) {
    const text = await failure(call(key, { ...args, modelId, revision: 0 }));
    expect(text).toMatch(/history.*read-only.*duplicate/i);
    expect(text).not.toMatch(/remove revision/i);
  }
  const deletion = { action: "delete", modelId, revision: 1 };
  expect(await failure(call("models", deletion))).toMatch(/current name/i);
  expect(await failure(call("models", { ...deletion, name: "A" }))).not.toMatch(/panel|retry/i);
  const conflict = await failure(call("models", { ...deletion, revision: 0, name: "A" }));
  expect(conflict).toMatch(/SCULTA_REVISION_CONFLICT/);
  expect(request).toHaveBeenCalledOnce();
  const extra = await failure(call("export", { part: " ", path: "a.obj", format: "obj", modelId }));
  expect(extra).toMatch(/SCULTA_INVALID_ARGUMENTS.*part/);
  expect(state().view.models[0]?.revision).toBe(1);
});

it("suggests only read-only discovery for conflicting writes and preserves list pagination", async () => {
  const { call, create } = await setup();
  const modelId = await create("A");
  for (const args of [{ action: "delete", modelId, revision: 0 }, { sessionId: "other" }, { modelId }]) {
    const message = await failure(call("create", { name: "B", ...args }));
    expect(message).not.toMatch(/Retry:|sculta_create\(/);
    expect(message).toContain("sculta_list({})");
  }
  expect(await failure(call("models", { action: "create", name: "A", revision: 2 }))).not.toMatch(/Retry:/);
  expect(await failure(call("list", { offset: 20 }))).toContain(
    'sculta_models({"action":"list","offset":20})',
  );
});

it("delegates pre-step, ignores synthetic reminders and clears on new prompts and disposal", async () => {
  const { call, agent, eventsOn } = await setup();
  const listener = (name: string) => {
    const fn: unknown = eventsOn.mock.calls.find(([event]) => event === name)?.[1];
    if (typeof fn !== "function") throw new Error(`Missing ${name} listener`);
    return fn;
  };
  const pre = listener("agent/pre-step");
  const next = vi.fn(async () => ({ kind: "enter", messages: [], startsRequestSeries: true }));
  const step = async (turn: number, kind: string) => {
    const result = await pre({ agent, turn, messages: [{ source: { kind } }] }, next);
    expect(result).toEqual({ kind: "enter", messages: [], startsRequestSeries: true });
  };
  const bad = () => failure(call("models", { action: "create", name: "A", offset: 2 }));
  await step(1, "user");
  await bad();
  await bad();
  await step(1, "repeat-tool-reminder");
  expect(await bad()).toMatch(/repeated/i);
  await step(1, "user");
  expect(await bad()).not.toMatch(/repeated/i);
  await bad();
  await step(2, "runtime-context");
  expect(await bad()).not.toMatch(/repeated/i);
  await bad();
  listener("session/disposed")(agent.session);
  expect(await bad()).not.toMatch(/repeated/i);
  expect(next).toHaveBeenCalledTimes(4);
});

it("escalates the third same-cause failure across unrelated calls but resets after success or a different cause", async () => {
  const { call, agent } = await setup();
  const invalid = (name: string, who = agent) =>
    failure(call("models", { action: "create", offset: 2, name }, who));
  expect(await invalid("A")).not.toMatch(/repeated/i);
  expect(await invalid("B")).not.toMatch(/repeated/i);
  await call("spec", {});
  expect(await invalid("C", { session: agent.session })).not.toMatch(/repeated/i);
  const third = await invalid("C");
  expect(third).toMatch(/repeated.*changing.*name/i);
  expect(third).toContain('sculta_create({"name":"C"})');
  await call("create", { name: "OK" });
  expect(await invalid("D")).not.toMatch(/repeated/i);
  await invalid("E");
  await failure(call("models", { action: "create", revision: 1, name: "F" }));
  expect(await invalid("G")).not.toMatch(/repeated/i);
  for (const revision of [1, 2, 3]) {
    const message = await failure(call("inspect", { action: "spec", modelId: "default", revision }));
    expect(/repeated/i.test(message)).toBe(revision === 3);
  }
});

it("can run the suggested fix once and preserves other failure types", async () => {
  const { call, state, publish } = await setup();
  const message = await failure(call("models", { action: "create", name: "A", offset: 2, revision: 3 }));
  const [, key, args] = /Retry: sculta_(\w+)\((\{.*\})\)$/.exec(message) ?? [];
  if (!key || !args) throw new Error("Expected a complete JSON suggestion");
  await call(key, JSON.parse(args));
  expect(state().view.models).toMatchObject([{ name: "A", revision: 0 }]);
  await expect(call("eval", { code: "bad_identifier" })).rejects.toThrow(/line 1/);
  await call("eval", { code: "a=box(1,2,3)" });
  const denied = await failure(call("export", { format: "fbx", path: "output.fbx" }));
  expect(denied).toMatch(/not authorized/);
  expect(denied).not.toMatch(/retry/i);
  for (const type of ["AbortError", "TimeoutError"]) {
    const reason = new DOMException("Stopped", type);
    await expect(call("eval", { code: "a=box(2,2,2)" }, undefined, AbortSignal.abort(reason))).rejects.toBe(
      reason,
    );
  }
  publish.mockRejectedValueOnce(new Error("private path"));
  const unknown = await failure(call("export", { format: "obj", path: "output.obj" }));
  expect(unknown).toMatch(/check the destination/i);
  expect(unknown).not.toMatch(/private path|no change committed|retry/i);
  expect(state().view.models[0]?.revision).toBe(1);
  await expect(call("models", { action: "exports" })).resolves.toMatchObject({ total: 0 });
});

it("distinguishes first edits, missing targets, real default IDs and deleted workspaces", async () => {
  const { call, create, panel, state } = await setup();
  const edit = { code: "base=box(4,2,1)" };
  const first = await failure(call("eval", { ...edit, modelId: "default" }));
  expect(first).toMatch(/SCULTA_MODEL_NOT_FOUND.*omit modelId.*first edit/i);
  expect(first).toContain("sculta_create");
  expect(first).toContain("sculta_list({})");
  await call("eval", edit);
  await expect(call("inspect", { action: "scene", modelId: "default", revision: 0 })).resolves.toMatchObject({
    empty: true,
    revision: 0,
  });
  const stale = await failure(call("eval", { ...edit, expectedRevision: 0 }));
  expect(stale).toMatch(/SCULTA_REVISION_CONFLICT.*expected 0, current 1.*sculta_list/);
  await expect(call("inspect", { action: "scene", revision: 5 })).rejects.toThrow(
    /SCULTA_REVISION_NOT_FOUND.*5.*1/,
  );
  const other = await create("Other");
  const foreign = await (await setup()).create("Private name");
  for (const args of [edit, { ...edit, modelId: foreign }]) {
    const err = await failure(call("eval", args));
    expect(err).toContain("sculta_list({})");
    expect(err).not.toMatch(/omit modelId|Private name/);
  }
  expect(state().view.models[0]?.revision).toBe(1);
  await panel({ action: "delete", modelId: "default", revision: 1, name: "Model 1" });
  await expect(call("eval", { ...edit, modelId: "default" })).rejects.toThrow(/SCULTA_MODEL_NOT_FOUND/);
  await panel({ action: "delete", modelId: other, revision: 0, name: "Other" });
  const deleted = await failure(call("eval", edit));
  expect(deleted).toContain("sculta_create");
  expect(deleted).not.toMatch(/omit modelId/);
  expect(state().view.models).toEqual([]);
});

it("returns a bounded actionable message with all invalid fields and a usable name", async () => {
  const { call, state } = await setup();
  const name = 'Desk "A"';
  const text = await failure(call("models", { action: "create", name, offset: 2, revision: 3 }));
  expect(text).toMatch(/SCULTA_INVALID_ARGUMENTS sculta_models\(create\).*remove.*offset.*revision/i);
  expect(text).toMatch(/no model was created/i);
  expect(text).toContain(`sculta_create(${JSON.stringify({ name })})`);
  expect(state().view.error).toBe(`Error: ${text}`);
  const secret = "/private/example/file";
  const huge = await failure(call("create", { name: secret, ["x".repeat(1000)]: secret }));
  expect(huge.length).toBeLessThan(500);
  expect(huge).not.toContain(secret);
  expect(huge).toContain("sculta_list({})");
  const errors = await failure(call("inspect", { action: "spec", part: "spec", modelId: "", revision: -1 }));
  for (const key of ["part", "modelId", "revision"]) expect(errors).toContain(key);
  expect(errors).not.toMatch(/regex|unrecognized_keys|Zod|must match pattern/);
  expect(errors).toContain("sculta_spec({})");
  expect(await failure(call("eval", { code: "x".repeat(65537), sessionId: secret }))).not.toMatch(
    /xxxx|private/,
  );
  expect(state().view.serial).toBe(0);
});
