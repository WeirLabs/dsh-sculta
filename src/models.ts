import { z } from "zod";
import { type Change, changeSchema } from "./engine/index.js";
import { EngineError } from "./engine/protocol.js";
import { compatible } from "./versions/registry.js";
import { fileRecord, modelId, modelView, name, revision } from "./workspace-api.js";
import { WorkspaceError } from "./workspace-error.js";

const changeRecord = z
  .object({
    change: changeSchema,
    version: compatible,
    empty: z.boolean(),
    revision,
    parts: z.array(z.string()).readonly().default([]),
  })
  .readonly();
export const legacy = z.object({ sculta: changeRecord });
const identity = { modelId, name };
export const eventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("edit"), modelId, record: changeRecord }),
  z.object({ kind: z.literal("create"), ...identity }),
  z.object({ kind: z.literal("duplicate"), ...identity, source: modelId, revision }),
  z.object({ kind: z.literal("rename"), ...identity }),
  z.object({ kind: z.literal("delete"), ...identity, revision }),
  z.object({ kind: z.literal("export"), modelId, file: fileRecord }),
]);
export type Mutation = z.infer<typeof eventSchema>;
const seed = z
  .object({
    version: compatible.nullable(),
    empty: z.boolean(),
    history: z.array(changeSchema).readonly(),
    parts: z.array(z.string()).readonly(),
  })
  .readonly();
export const modelSchema = z
  .object({
    view: modelView,
    seed,
    records: z.array(changeRecord).readonly(),
    files: z.array(fileRecord).readonly(),
  })
  .readonly();
export type Model = z.infer<typeof modelSchema>;
export const defaultId = "default";
export function blank(
  id: string,
  display = "Model 1",
  base: z.infer<typeof seed> = { version: null, empty: true, history: [], parts: [] },
): Model {
  const { empty, parts, version } = base;
  return {
    seed: base,
    view: { modelId: id, name: display, revision: 0, empty, parts, version, busy: false, error: null },
    records: [],
    files: [],
  };
}
export function findModel(models: readonly Model[], id: string): Model {
  const model = models.find((m) => m.view.modelId === id);
  if (!model)
    throw new WorkspaceError(
      "MODEL_NOT_FOUND",
      "modelId does not identify an existing model in this session.",
    );
  return model;
}
export function snapshot(model: Model, at: number) {
  if (at === 0) return model.seed;
  const record = model.records[at - 1];
  if (!record || record.revision !== at)
    throw new WorkspaceError(
      "REVISION_NOT_FOUND",
      `Scene revision ${at} unavailable; current ${model.view.revision}.`,
    );
  const prefix = model.records.slice(0, at);
  const reset = prefix.findLastIndex((r) => r.change.kind === "tx" && r.change.action === "reset");
  const history = [...(reset < 0 ? model.seed.history : []), ...prefix.slice(reset + 1).map((r) => r.change)];
  return { history, empty: record.empty, parts: record.parts, version: record.version };
}
export function checkCopyBoundary(model: Model, change: Change) {
  if (!model.seed.history.length || change.kind !== "tx") return;
  let depth = 0;
  const checkpoints = new Set<string | undefined>();
  for (const { change: step } of model.records) {
    if (step.kind === "eval") {
      depth++;
      continue;
    }
    switch (step.action) {
      case "reset":
        return;
      case "checkpoint":
        checkpoints.add(step.tag);
        break;
      case "rollback":
        depth++;
        break;
      case "undo":
        depth--;
        break;
      default:
        return step.action satisfies never;
    }
  }
  if (
    (change.action === "undo" && depth <= 0) ||
    (change.action === "rollback" && !checkpoints.has(change.tag))
  )
    throw new EngineError(
      "geometry",
      "Cannot go back before the copy. Use a checkpoint saved in this model.",
    );
}
export function mutate(models: readonly Model[], event: Mutation): readonly Model[] {
  const id = event.modelId;
  const current = models.find((m) => m.view.modelId === id);
  const without = models.filter((m) => m.view.modelId !== id);
  if ("name" in event && without.some((m) => m.view.name === event.name))
    throw new WorkspaceError("NAME_TAKEN", "This model name is already used.");
  const replace = (value: Model) =>
    current ? models.map((m) => (m === current ? value : m)) : [...models, value];
  switch (event.kind) {
    case "create":
    case "duplicate": {
      if (current) throw new EngineError("runtime", "Duplicate model identity");
      const base =
        event.kind === "duplicate" ? snapshot(findModel(models, event.source), event.revision) : undefined;
      return [...models, blank(id, event.name, base?.empty ? { ...base, version: null } : base)];
    }
    case "rename": {
      const m = findModel(models, id);
      return replace({ ...m, view: { ...m.view, name: event.name } });
    }
    case "delete": {
      const { view } = findModel(models, id);
      if (view.revision !== event.revision)
        throw new WorkspaceError(
          "REVISION_CONFLICT",
          `Stale revision: expected ${event.revision}, current ${view.revision}. Confirm deletion again.`,
        );
      if (view.name !== event.name)
        throw new WorkspaceError("MODEL_CHANGED", "The model name has changed. Confirm deletion again.");
      return without;
    }
    case "export": {
      const m = findModel(models, id);
      if (event.file.modelId !== id || event.file.revision > m.view.revision)
        throw new EngineError("runtime", "Export revision mismatch");
      return replace({ ...m, files: [...m.files, event.file] });
    }
    case "edit": {
      const m = current ?? (id === defaultId && !models.length ? blank(id) : findModel(models, id));
      const { change, version, revision, empty, parts } = event.record;
      if (revision !== m.view.revision + 1 || (m.view.version && m.view.version !== version))
        throw new EngineError("runtime", "Stale revision or engine");
      const reset = change.kind === "tx" && change.action === "reset";
      const pin = reset ? null : (m.view.version ?? (empty ? null : version));
      return replace({
        ...m,
        records: [...m.records, event.record],
        view: { ...m.view, version: pin, empty, revision, parts, error: null },
      });
    }
    default:
      return event satisfies never;
  }
}
