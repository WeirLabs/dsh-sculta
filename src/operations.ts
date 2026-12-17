import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { BlendGrant } from "./blend-review.js";
import { commandSchema, EngineError, run } from "./engine/index.js";
import { checkCopyBoundary, findModel, type Mutation, mutate, snapshot } from "./models.js";
import { type OutputContext, publishExport } from "./output/index.js";
import type { Session } from "./projection.js";
import { expectRevision } from "./queue.js";
import type { Scenes } from "./scenes.js";
import { type Action, type ActionResult, actions, modelId, revision } from "./workspace-api.js";

export interface Caller {
  readonly session: Session;
  readonly signal: AbortSignal;
  readonly host?: { readonly id: string };
  readonly grant?: BlendGrant;
}
export const selector = z.object({
  modelId: modelId.optional(),
  revision: revision.optional(),
  expectedRevision: revision.optional(),
});
const fields = z.record(z.string(), z.unknown());
export function parseCommand(kind: "eval" | "tx" | "inspect", input: unknown) {
  const { modelId, expectedRevision, revision, ...rest } = fields.parse(input);
  const parsed = selector.parse({ modelId, revision, expectedRevision });
  if (kind !== "inspect" && revision !== undefined)
    throw new EngineError("syntax", "History is read-only. Duplicate to edit.");
  return { ...parsed, cmd: commandSchema.parse({ ...rest, kind }) };
}
export function editTarget(scenes: Scenes, session: Session, parsed: ReturnType<typeof parseCommand>) {
  const target = scenes.target(session, parsed.modelId, parsed.revision);
  expectRevision(target.model.view.revision, parsed.expectedRevision);
  if (parsed.cmd.kind === "tx") checkCopyBoundary(target.model, parsed.cmd);
  return target;
}
export class Operations {
  constructor(
    readonly ctx: OutputContext,
    readonly scenes: Scenes,
  ) {}
  async perform(source: Caller, input: Action): Promise<{ event: Mutation; response: ActionResult }> {
    const { session, signal } = source;
    const models = this.scenes.handle.stateOf(session).models;
    signal.throwIfAborted();
    let event: Mutation;
    switch (input.action) {
      case "create":
        event = { kind: "create", modelId: randomUUID(), name: input.name };
        break;
      case "rename":
        event = { kind: "rename", modelId: input.modelId, name: input.name };
        break;
      case "delete":
        event = { kind: "delete", modelId: input.modelId, name: input.name, revision: input.revision };
        break;
      case "duplicate": {
        const original = findModel(models, input.modelId);
        const base = snapshot(original, input.revision);
        if (!base.empty && base.version) await this.scenes.versions.resolve(base.version);
        event = {
          kind: "duplicate",
          modelId: randomUUID(),
          source: input.modelId,
          name: input.name,
          revision: input.revision,
        };
        break;
      }
      case "export":
        return this.save(source, input);
      default:
        return input satisfies never;
    }
    const updated = mutate(models, event);
    const revision =
      event.kind === "delete" ? event.revision : findModel(updated, event.modelId).view.revision;
    signal.throwIfAborted();
    return { event, response: { modelId: event.modelId, revision } };
  }
  private async save(source: Caller, input: Extract<Action, { action: "export" }>) {
    const { session, signal } = source;
    const { format, part, modelId, revision, path } = input;
    if (format === "blend") return this.scenes.reviews.deliver(this, source, input);
    const target = this.scenes.target(session, modelId, revision);
    const { history, empty } = snapshot(target.model, revision);
    if (empty) throw new EngineError("geometry", "Cannot export an empty model");
    if (source.host !== undefined || this.ctx.sandboxPolicy.resolve({ session }).mode === "read-only")
      throw new EngineError("runtime", "Export requires local workspace write access");
    const fbx = format === "fbx" ? await this.scenes.reviews.fbx(this, source, input) : undefined;
    return this.scenes.usingEngine(target, signal, async (entry) => {
      const result = await run(
        entry,
        { history, command: { kind: "export", format: format === "fbx" ? "glb" : format, part } },
        signal,
      );
      if (!result.bytes || (part && !result.parts.includes(part)))
        throw new EngineError("geometry", "No matching geometry");
      const bytes = fbx ? await fbx.convert(result.bytes) : result.bytes;
      findModel(this.scenes.handle.stateOf(session).models, modelId);
      await publishExport(this.ctx, source, {
        format,
        path,
        bytes,
        ...(fbx && { expectedTarget: fbx.destination }),
      });
      const file = { modelId, revision, path, bytes: bytes.length, format, ...(part ? { part } : {}) };
      return { event: { kind: "export", modelId, file } as const, response: { modelId, revision, file } };
    });
  }
}
export function exportAction(scenes: Scenes, session: Session, input: unknown) {
  const { modelId, revision } = selector.parse(input);
  const target = scenes.target(session, modelId, revision);
  return actions.parse({
    ...fields.parse(input),
    action: "export",
    modelId: target.model.view.modelId,
    revision: target.revision,
  });
}
