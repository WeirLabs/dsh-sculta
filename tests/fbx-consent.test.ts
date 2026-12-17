import { expect, it } from "vitest";
import { fixture } from "./blend-fixture.js";
import { session, signal } from "./tool-session.js";

const file = { format: "fbx", path: "result.fbx" } as const;

it("invalidates a pending FBX tool approval after a Blender change", async () => {
  const { request, identity, convert, call, publish } = await fixture();
  request.mockImplementationOnce(async () => {
    identity.mockResolvedValue("blender-b");
    return "allowed-once";
  });
  await expect(call("export", file)).rejects.toThrow(/CHANGED/);
  expect(request).toHaveBeenCalledOnce();
  expect(convert).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
it("discards the FBX after a configuration change during conversion", async () => {
  const { request, identity, convert, call, publish } = await fixture();
  request.mockResolvedValue("allowed-once");
  convert.mockImplementationOnce(async () => {
    identity.mockResolvedValue("blender-b");
    return Buffer.from("fbx");
  });
  await expect(call("export", file)).rejects.toThrow(/CHANGED/);
  expect(convert).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
});
it("requires a panel confirmation even for a configured FBX converter", async () => {
  const { panel, target, convert, publish } = await fixture();
  await expect(panel({ action: "export", ...target, ...file })).rejects.toThrow(/CHANGED/);
  expect(convert).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
it.each(["reconfigured", "target", "session", "revision", "part", "format"])(
  "refuses a stale FBX panel review after a change: %s",
  async (mode) => {
    const { scenes, workspace, target, identity, publish, convert, project } = await fixture();
    const selection = { ...target, ...file };
    const { ticket } = await scenes.reviews.fbxPanel(workspace, { session, signal }, selection);
    if (mode === "reconfigured") identity.mockResolvedValue("blender-b");
    const owner = mode === "session" ? { id: "other" } : session;
    const action = {
      action: "export" as const,
      ...selection,
      ticket,
      ...(mode === "target" && { path: "changed.fbx" }),
      ...(mode === "part" && { part: "plate" }),
      ...(mode === "revision" && { revision: 0 }),
      ...(mode === "format" && { format: "blend" as const, path: "changed.blend" }),
    };
    await expect(workspace.perform({ session: owner, signal }, action)).rejects.toThrow();
    expect(convert).not.toHaveBeenCalled();
    expect(project).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  },
);
it("consumes an FBX ticket only once on the original panel channel", async () => {
  const { scenes, workspace, target, publish, convert, call, panel, request } = await fixture();
  const selection = { ...target, ...file };
  const { ticket } = await scenes.reviews.fbxPanel(workspace, { session, signal }, selection);
  await expect(call("export", { ...selection, ticket })).rejects.toThrow(/SCULTA_INVALID_ARGUMENTS/);
  const action = { action: "export" as const, ...selection, ticket };
  await panel(action);
  await expect(panel(action)).rejects.toThrow(/SCULTA_FBX_CHANGED/);
  expect(request).not.toHaveBeenCalled();
  expect(convert).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
});
