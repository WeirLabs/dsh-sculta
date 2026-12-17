import { vi } from "vitest";
import { Operations } from "../src/operations.js";
import type { Converter } from "../src/scenes.js";
import { type BlendRequest, type BlendReview, fileRecord } from "../src/workspace-api.js";
import { session, setup, signal } from "./tool-session.js";

export const shape = "plate=box(4,2,0.4)|cut(cyl(0.5,1))\npin=cyl(0.2,1)";
export const mixed = `${shape}\ncap=box(2,1,1)|inset(top,0.1,depth=0.2)`;
export const built = { bytes: Buffer.from("validated bytes"), version: "4.5.18", deviations: [] } as const;
export async function fixture(code = shape) {
  const project = vi.fn<Converter["project"]>().mockResolvedValue(built);
  const identity = vi.fn<Converter["identity"]>().mockResolvedValue("blender-a");
  const convert = vi.fn<Converter["convert"]>().mockResolvedValue(Buffer.from("fbx"));
  const converter: Converter = {
    identity,
    project,
    convert,
    settings: async () => ({ ready: true, blend: true, fbx: true, version: built.version, error: null }),
  };
  const tools = await setup(undefined, converter);
  const { scenes, ctx, call, create } = tools;
  const modelId = await create("A");
  await call("eval", { code, unit: "mm" });
  const target = { modelId, revision: 1, format: "blend", path: "result.blend" } as const;
  const workspace = new Operations(ctx, scenes);
  const review = (input: BlendRequest = target) =>
    scenes.reviews.panel(workspace, { session, signal }, input);
  const action = (result: BlendReview, input: BlendRequest = target) => ({
    action: "export" as const,
    ...input,
    ticket: result.ticket,
  });
  const deliver = async (input: BlendRequest = target) => fileRecord.parse(await call("export", input));
  return { ...tools, workspace, project, identity, convert, target, review, action, deliver };
}
