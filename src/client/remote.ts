import type { VersionRequest, VersionStatus } from "../versions/index.js";
import type { contribution } from "../wire.js";
import type { Action, ActionResult, BlenderInput, BlenderStatus, Details } from "../workspace-api.js";
import { parseScene, release } from "./geometry.js";

export type SessionId = string & { readonly __brand: "SessionId" };
export type Result<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error };
export interface Remote {
  $mount(table: typeof contribution): Promise<() => void>;
  readonly sculta: {
    versions(input: VersionRequest, signal: AbortSignal): Promise<Result<VersionStatus>>;
    preview(
      sessionId: SessionId,
      modelId: string,
      revision: number,
      signal: AbortSignal,
    ): Promise<Result<Uint8Array>>;
    details(
      sessionId: SessionId,
      modelId: string,
      revision: number,
      offset: number,
      signal: AbortSignal,
    ): Promise<Result<Details>>;
    act(sessionId: SessionId, input: Action, signal: AbortSignal): Promise<Result<ActionResult>>;
    blender(input: BlenderInput, signal: AbortSignal): Promise<Result<BlenderStatus>>;
  };
}
export type Copy = (key: keyof typeof import("../../locale/en.json").ui) => string;
export interface ClientProps {
  readonly api: Remote["sculta"];
  readonly t: Copy;
}

export async function loadScene(request: Promise<Result<Uint8Array>>, signal: AbortSignal) {
  const result = await request;
  if (signal.aborted) return;
  if (!result.ok) throw result.error;
  const model = await parseScene(result.value);
  if (signal.aborted) {
    release(model.scene);
    return;
  }
  return model;
}
