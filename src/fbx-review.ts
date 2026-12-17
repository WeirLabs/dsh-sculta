import { createHash } from "node:crypto";
import { EngineError } from "./engine/index.js";
import { snapshot } from "./models.js";
import type { Caller, Operations } from "./operations.js";
import { preflight } from "./output/index.js";
import type { Action, FbxRequest } from "./workspace-api.js";

// A static FBX still executes a program. Bind its approval before waiting for the user.
export async function inspectFbx(
  workspace: Operations,
  source: Caller,
  input: FbxRequest | Extract<Action, { action: "export" }>,
) {
  const { modelId, revision, path, part } = input;
  const { session, signal } = source;
  const { scenes, ctx } = workspace;
  const target = scenes.target(session, modelId, revision);
  const { history, version, empty, parts } = snapshot(target.model, revision);
  if (empty || !version || (part && parts.length && !parts.includes(part)))
    throw new EngineError("geometry", "Select a nonempty revision and an existing part for FBX.");
  const destination = await preflight(ctx, source, input);
  const blender = scenes.blender;
  const status = await blender?.settings({ action: "status" }, signal);
  if (!blender || !status?.ready || !status.fbx || !status.version)
    throw new EngineError(
      "runtime",
      status?.error ?? "FBX not authorized. Configure Blender in settings first.",
    );
  const identity = await blender.identity(signal, "fbx");
  signal.throwIfAborted();
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        "fbx",
        modelId,
        revision,
        version,
        history,
        part,
        path,
        destination,
        status.version,
        identity,
      ]),
    )
    .digest("hex");
  return { key, identity, destination, blender, version: status.version };
}
