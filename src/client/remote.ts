import type { PartStats, PreviewPayload } from "../preview.js";
import type { VersionRequest, VersionStatus } from "../versions/index.js";
import type { contribution } from "../wire.js";
import type {
  Action,
  ActionResult,
  BlenderInput,
  BlenderStatus,
  BlendRequest,
  BlendReview,
  Details,
  FbxRequest,
  FbxReview,
} from "../workspace-api.js";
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
    ): Promise<Result<PreviewPayload>>;
    details(
      sessionId: SessionId,
      modelId: string,
      revision: number,
      offset: number,
      signal: AbortSignal,
    ): Promise<Result<Details>>;
    act(sessionId: SessionId, input: Action, signal: AbortSignal): Promise<Result<ActionResult>>;
    blender(input: BlenderInput, signal: AbortSignal): Promise<Result<BlenderStatus>>;
    blendReview(sessionId: SessionId, input: BlendRequest, signal: AbortSignal): Promise<Result<BlendReview>>;
    fbxReview(sessionId: SessionId, input: FbxRequest, signal: AbortSignal): Promise<Result<FbxReview>>;
  };
}
export type Copy = (key: keyof typeof import("../../locale/en.json").ui) => string;
export interface ClientProps {
  readonly api: Remote["sculta"];
  readonly t: Copy;
}

export async function loadScene(request: Promise<Result<PreviewPayload>>, signal: AbortSignal) {
  const result = await request;
  if (signal.aborted) return;
  if (!result.ok) throw result.error;
  const model = await parseScene(result.value.glb);
  if (signal.aborted) {
    release(model.scene);
    return;
  }
  const statistics = new Map<string, PartStats>();
  const seen = new Set<string>();
  for (const part of result.value.statistics ?? []) {
    const { name } = part;
    if (!model.parts.has(name) || model.groups.has(name) || model.ambiguous.has(name)) continue;
    if (seen.has(name)) {
      statistics.delete(name);
      continue;
    }
    seen.add(name);
    statistics.set(name, model.unit ? part : { ...part, size: undefined });
  }
  return { ...model, statistics };
}
