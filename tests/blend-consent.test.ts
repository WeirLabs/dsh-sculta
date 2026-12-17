import { expect, it, vi } from "vitest";
import { actions, blendRequest } from "../src/workspace-api.js";
import { built, fixture, mixed } from "./blend-fixture.js";
import { session, signal } from "./tool-session.js";

it.each([
  { approved: true },
  { ticket: "fake" },
  { argv: [] },
  { path: "x.fbx", format: "fbx", allowBake: ["0".repeat(24)] },
  { allowBake: [] },
  { allowBake: ["bad"] },
  { allowBake: ["f".repeat(24), "f".repeat(24)] },
  { executable: "blender" },
  { script: "pass" },
])("rejects extra fields or invalid bake requests before execution %#", async (fields) => {
  const { target, call, request, project } = await fixture();
  const input = { ...target, ...fields };
  expect(blendRequest.safeParse(input).success).toBe(false);
  expect(actions.safeParse({ action: "export", ...input }).success).toBe(false);
  await expect(call("export", input)).rejects.toThrow(/SCULTA_INVALID_ARGUMENTS/);
  expect(request).not.toHaveBeenCalled();
  expect(project).not.toHaveBeenCalled();
});
it("does not start a job when a tool asks for losses without user permission", async () => {
  const { call, review, target, request, project, publish } = await fixture(mixed);
  const first = await review();
  const allowBake = first.analysis.parts.filter((p) => p.state === "needsBake").map((p) => p.id);
  expect(first.ticket).toBeUndefined();
  await expect(call("export", { ...target, allowBake })).rejects.toThrow(/authorized/);
  expect(request).toHaveBeenCalledOnce();
  expect(project).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
it("requires an actual approval service", async () => {
  const { ctx, call, target, project } = await fixture();
  vi.spyOn(ctx, "get").mockReturnValue(undefined);
  await expect(call("export", target)).rejects.toThrow(/authorized/);
  expect(project).not.toHaveBeenCalled();
});
it("does not consume a panel approval via a tool", async () => {
  const { action, review, call, project } = await fixture();
  const selected = action(await review());
  await expect(call("export", selected)).rejects.toThrow(/SCULTA_INVALID_ARGUMENTS/);
  expect(project).not.toHaveBeenCalled();
});
it("does not accept IDs for static or out-of-scope members", async () => {
  const { call, target, review, request } = await fixture(mixed);
  const { analysis } = await review();
  await expect(
    call("export", { ...target, part: "plate", allowBake: analysis.parts.map((p) => p.id) }),
  ).rejects.toThrow(/allowBake/);
  expect(request).not.toHaveBeenCalled();
});
it.each(["path", "part", "configuration", "age", "replaced", "session", "closed", "selection"] as const)(
  "rejects panel review when %s changes",
  async (mode) => {
    const { workspace, review, action, identity, scenes, project } = await fixture();
    const initial = await review();
    const input = action(initial);
    const clock = vi.spyOn(Date, "now");
    try {
      if (mode === "configuration") identity.mockResolvedValue("blender-b");
      if (mode === "age") clock.mockReturnValue(Date.now() + 300001);
      if (mode === "replaced") await review();
      if (mode === "closed") scenes.close(session);
      const change = {
        path: { path: "different.blend" },
        part: { part: "pin" },
        selection: { allowBake: initial.analysis.parts.map((p) => p.id) },
        configuration: {},
        age: {},
        replaced: {},
        session: {},
        closed: {},
      };
      const owner = mode === "session" ? { id: "other" } : session;
      await expect(
        workspace.perform({ session: owner, signal }, { ...input, ...change[mode] }),
      ).rejects.toThrow();
      expect(project).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  },
);
it("cannot reuse a consumed panel ticket even at the same path", async () => {
  const { panel, review, action, project } = await fixture();
  const input = action(await review());
  await panel(input);
  await expect(panel(input)).rejects.toThrow(/SCULTA_BLEND_CHANGED/);
  expect(project).toHaveBeenCalledOnce();
});
it("keeps the original implicit revision when editing during tool approval", async () => {
  const { call, target, request, model } = await fixture();
  request.mockImplementationOnce(async () => {
    await call("eval", { code: "plate=box(2,1,1)" });
    return "allowed-once";
  });
  const file = await call("export", {
    modelId: target.modelId,
    format: "blend",
    path: target.path,
    part: "plate",
  });
  expect(file).toMatchObject({ revision: 1, blend: { parts: [{ name: "plate", operations: ["cut"] }] } });
  expect(model(target.modelId).view.revision).toBe(2);
});
it("discards a late tool approval when the originating session closed", async () => {
  const { call, target, request, scenes, project, publish } = await fixture();
  request.mockImplementationOnce(async () => {
    scenes.close(session);
    return "allowed-once";
  });
  await expect(call("export", target)).rejects.toThrow();
  expect(project).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
it("does not publish if confirmation expires during conversion", async () => {
  const { review, panel, action, project, publish } = await fixture();
  const selected = action(await review());
  const clock = vi.spyOn(Date, "now");
  try {
    project.mockImplementationOnce(async () => {
      clock.mockReturnValue(Date.now() + 300001);
      return built;
    });
    await expect(panel(selected)).rejects.toThrow(/SCULTA_BLEND_CHANGED/);
    expect(publish).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});
it("returns new losses without approving them or publishing any provisional result", async () => {
  const { review, panel, action, target, project, publish } = await fixture(mixed);
  const list = await review();
  const selection = {
    ...target,
    allowBake: list.analysis.parts.filter((p) => p.state === "needsBake").map((p) => p.id),
  };
  const request = action(await review(selection), selection);
  project.mockImplementationOnce(async (plan) => ({
    ...built,
    deviations: plan.parts.filter((p) => p.name === "plate").map((p) => p.id),
  }));
  await expect(panel(request)).rejects.toThrow(/SCULTA_BLEND_CONSENT/);
  expect(publish).not.toHaveBeenCalled();
  const next = await review(selection);
  expect(next.ticket).toBeUndefined();
  expect(next.analysis.parts.filter((p) => p.state === "needsBake").map((p) => p.name)).toEqual([
    "cap",
    "plate",
  ]);
});
