import { expect, it, vi } from "vitest";
import { findModel } from "../src/models.js";
import { projection } from "../src/projection.js";
import { built, fixture, mixed } from "./blend-fixture.js";
import { session, signal } from "./tool-session.js";

it("replays the confirmed history before a later reset using its original engine", async () => {
  const { call, review, action, panel, project, target } = await fixture();
  const selected = action(await review());
  await call("tx", { action: "reset" });
  await call("eval", { code: "other=box(5,6,7)", unit: "cm" });
  await panel(selected);
  expect(project.mock.calls[0]?.[0]).toMatchObject({
    engineVersion: "0.4.7",
    unit: "mm",
    parts: [{ name: "pin" }, { name: "plate", modifiers: [{ op: "cut" }] }],
  });
  expect(await call("models", { action: "exports", modelId: target.modelId })).toMatchObject({
    total: 1,
    exports: [{ revision: 1 }],
  });
});
it("plans the rolled-back branch independently of the pre-rollback revision", async () => {
  const { call, review, target, project, publish } = await fixture();
  await call("tx", { action: "checkpoint", tag: "v" });
  await call("eval", { code: "plate=box(2,1,1)" });
  await call("tx", { action: "rollback", tag: "v" });
  const plans = await Promise.all([3, 4].map((revision) => review({ ...target, revision, part: "plate" })));
  expect(plans.map((p) => p.analysis.parts)).toMatchObject([
    [{ name: "plate", state: "base", operations: [] }],
    [{ name: "plate", state: "editable", operations: ["cut"] }],
  ]);
  expect(project).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
it("uses the caller's history for identical model and part names in two sessions", async () => {
  const a = await fixture();
  const b = await fixture("plate=box(7,1,1)");
  const other = { id: "another" };
  vi.spyOn(a.scenes.handle, "stateOf").mockImplementation((s) => (s === other ? b.state() : a.state()));
  const selected = a.action(await a.review());
  const local = await a.scenes.reviews.panel(a.workspace, { session: other, signal }, b.target);
  expect(local.analysis.parts).toMatchObject([{ name: "plate", state: "base", operations: [] }]);
  await expect(a.workspace.perform({ session: other, signal }, selected)).rejects.toThrow(
    /SCULTA_BLEND_CHANGED/,
  );
  expect(a.project).not.toHaveBeenCalled();
});
it("uses a duplicate seed at nonempty revision zero after deleting the original", async () => {
  const { panel, deliver, target, request, project } = await fixture();
  const modelId = await panel({ action: "duplicate", modelId: target.modelId, revision: 1, name: "Copy" });
  await panel({ action: "delete", modelId: target.modelId, name: "A", revision: 1 });
  request.mockResolvedValue("allowed-once");
  const file = await deliver({ ...target, modelId, revision: 0, part: "plate" });
  expect(file).toMatchObject({
    modelId,
    revision: 0,
    part: "plate",
    blend: { parts: [{ name: "plate", operations: ["cut"] }] },
  });
  expect(project.mock.calls[0]?.[0].parts).toHaveLength(1);
});
it("does not use the baseline instead of an unavailable pinned engine", async () => {
  const { versions, review, project } = await fixture();
  vi.spyOn(versions, "resolve").mockRejectedValue(new RangeError("missing version"));
  await expect(review()).rejects.toThrow(RangeError);
  expect(project).not.toHaveBeenCalled();
});
it("preserves mixed and old records and replays neither processes nor writes", async () => {
  const { review, action, panel, call, request, project, publish, target, events, state } =
    await fixture(mixed);
  await call("export", { ...target, format: "glb", path: "a.glb" });
  request.mockResolvedValue("allowed-once");
  await call("export", { ...target, format: "fbx", path: "b.fbx" });
  const list = await review();
  const selection = {
    ...target,
    allowBake: list.analysis.parts.filter((p) => p.state === "needsBake").map((p) => p.id),
  };
  await panel(action(await review(selection), selection));
  const prefix = events.length;
  await call("export", { ...target, part: "plate", path: "plate.blend" });
  const expected = ["glb", "fbx", "blend", "blend"];
  const restore = (count: number) =>
    findModel(
      events.slice(0, count).reduce((s, e) => projection.apply(s, e), projection.init()).models,
      target.modelId,
    );
  expect(restore(prefix).files.map((f) => f.format)).toEqual(expected.slice(0, 3));
  const model = restore(events.length);
  expect(model.view.revision).toBe(1);
  expect(model.files.map((f) => f.format)).toEqual(expected);
  expect(model.files[2]?.blend?.parts).toMatchObject([
    { state: "baked", loss: { op: "inset" } },
    { state: "base" },
    { state: "editable" },
  ]);
  expect(model.files).toEqual(
    projection.stateSchema.parse(JSON.parse(JSON.stringify(state()))).models[0]?.files,
  );
  expect(JSON.stringify(model.files)).not.toMatch(/ticket|vertices|reference|\.py|allowBake|box\(/);
  expect(project).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(4);
});
it.each(["turn/end", "tool/result"])(
  "flags an unconfirmed export on %s without a usable receipt",
  async (type) => {
    const { send, target, model } = await fixture();
    send("tool/call", { callId: "lost", name: "sculta_export", arguments: JSON.stringify(target) });
    send(type, { message: { toolCallId: "lost", content: [{ type: "text", text: "{}" }] } });
    const after = model(target.modelId);
    expect(after.files).toHaveLength(0);
    expect(after.view.error).toMatch(/^SCULTA_UNCONFIRMED:/);
  },
);
it.each([
  "read-only",
  "exists",
  "link",
  "missing",
  "ambiguous",
  "wrong-suffix",
  "outside",
  "remote",
] as const)("blocks %s before execution", async (mode) => {
  const { ctx, call, target, workspace, create, request, project, publish } = await fixture();
  if (mode === "read-only")
    vi.spyOn(ctx.sandboxPolicy, "resolve").mockReturnValue({ workspaceRoot: "/x", mode: "read-only" });
  if (mode === "exists" || mode === "link")
    vi.spyOn(ctx.fs, "lstat").mockResolvedValue({ type: mode === "exists" ? "file" : "symlink" });
  if (mode === "ambiguous") await create("B");
  const file =
    mode === "ambiguous"
      ? { format: "blend", path: target.path }
      : {
          ...target,
          ...(mode === "missing" && { part: "absent" }),
          ...(mode === "wrong-suffix" && { path: "x.fbx" }),
          ...(mode === "outside" && { path: "../x.blend" }),
        };
  const result =
    mode === "remote"
      ? workspace.scenes.reviews.panel(workspace, { session, signal, host: { id: "remote" } }, target)
      : call("export", file);
  await expect(result).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect(project).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
it.each(["denied", "retargeted", "oversized", "version", "deleted", "cancelled"] as const)(
  "never publishes a %s conversion",
  async (mode) => {
    const { ctx, review, workspace, action, target, project, publish, model, scenes } = await fixture();
    const input = action(await review());
    const cancel = new AbortController();
    project.mockImplementationOnce(async () => {
      if (mode === "denied")
        vi.spyOn(ctx.sandboxPolicy, "resolve").mockReturnValue({ workspaceRoot: "/x", mode: "read-only" });
      if (mode === "retargeted")
        vi.spyOn(ctx.fs, "resolve").mockImplementation(async (path) => ({
          targetKey: `new:${path}`,
          displayPath: path,
        }));
      if (mode === "deleted") vi.spyOn(scenes.handle, "stateOf").mockReturnValue(projection.init());
      if (mode === "cancelled") cancel.abort();
      return {
        ...built,
        ...(mode === "oversized" && { bytes: new Uint8Array(32 * 1024 * 1024 + 1) }),
        ...(mode === "version" && { version: "9.0.0" }),
      };
    });
    await expect(workspace.perform({ session, signal: cancel.signal }, input)).rejects.toThrow();
    expect(project).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    expect(model(target.modelId).files).toHaveLength(0);
  },
);
