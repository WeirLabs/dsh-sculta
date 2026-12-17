import { randomUUID } from "node:crypto";
import type { PartId, Plan } from "../packages/sculta-blender-exporter/src/plan.js";
import { BlendReviews } from "./blend-review.js";
import { type Command, capabilities, EngineError, run } from "./engine/index.js";
import { blank, defaultId, findModel, type Model, snapshot } from "./models.js";
import type { Handle, Session } from "./projection.js";
import { SessionQueue } from "./queue.js";
import type { Versions } from "./versions/index.js";
import type { BlenderInput, BlenderStatus, Details } from "./workspace-api.js";
import { WorkspaceError } from "./workspace-error.js";

export interface Converter {
  settings(input: BlenderInput, signal: AbortSignal): Promise<BlenderStatus>;
  convert(bytes: Uint8Array, identity: string, signal: AbortSignal): Promise<Uint8Array>;
  identity(signal: AbortSignal, format?: "blend" | "fbx"): Promise<string>;
  project(
    plan: Plan,
    identity: string,
    signal: AbortSignal,
  ): Promise<{
    readonly bytes: Uint8Array;
    readonly version: string;
    readonly deviations: readonly PartId[];
  }>;
}
export type Target = { readonly model: Model; readonly revision: number };
export function pages(m: Model, offset: number) {
  const history: Details["history"] = m.records
    .slice(Math.max(0, m.records.length - offset - 20), Math.max(0, m.records.length - offset))
    .reverse()
    .map((r) => ({
      revision: r.revision,
      empty: r.empty,
      version: r.version,
      action: r.change.kind === "eval" ? "eval" : r.change.action,
    }));
  const exports = m.files
    .slice(Math.max(0, m.files.length - offset - 20), Math.max(0, m.files.length - offset))
    .reverse();
  const hasSeed = m.seed.history.length > 0;
  if (hasSeed && offset <= m.records.length && offset + 20 > m.records.length)
    history.push({ revision: 0, version: m.seed.version, empty: m.seed.empty, action: "duplicate" });
  return { history, exports, totalHistory: m.records.length + Number(hasSeed), totalExports: m.files.length };
}
export class Scenes extends SessionQueue {
  readonly reviews = new BlendReviews();
  readonly #pins = new Map<string, Set<string>>();
  readonly #support = new Map<string, Awaited<ReturnType<typeof capabilities>>>();
  constructor(
    readonly versions: Versions,
    handle: Handle,
    readonly blender?: Converter,
  ) {
    super(handle);
  }
  sync(session: Session) {
    const previous = this.#pins.get(session.id) ?? new Set<string>();
    const next = new Set<string>();
    for (const { view } of this.handle.stateOf(session).models) {
      if (!view.version) continue;
      const key = JSON.stringify([session.id, view.modelId]);
      this.versions.pin(key, view.version);
      next.add(key);
    }
    for (const key of previous) if (!next.has(key)) this.versions.pin(key, undefined);
    this.#pins.set(session.id, next);
    this.notify(session);
  }
  override close(session: Session) {
    super.close(session);
    this.reviews.close(session);
    for (const key of this.#pins.get(session.id) ?? []) this.versions.pin(key, undefined);
    this.#pins.delete(session.id);
  }
  async list(session: Session, offset: number, signal: AbortSignal) {
    const { models } = this.handle.stateOf(session);
    const rows = [];
    for (const model of models.slice(offset, offset + 20)) {
      const { modelId, name, version, revision, empty, parts } = model.view;
      const row = { modelId, name, version: version ?? "", revision, empty };
      if (empty || parts.length) {
        rows.push({ ...row, parts });
        continue;
      }
      // v0.1.2 receipts did not record part names. Replay only missing summaries.
      try {
        const result = await this.compute({ model, revision }, { kind: "inspect", action: "scene" }, signal);
        rows.push({ ...row, parts: result.parts });
      } catch (error) {
        if (!(error instanceof Error) || signal.aborted) throw error;
        rows.push({ ...row, error: error.message });
      }
    }
    return { total: models.length, models: rows };
  }
  target(session: Session, id?: string, at?: number): Target {
    const { models, started } = this.handle.stateOf(session);
    const model =
      id !== undefined
        ? findModel(models, id)
        : models.length === 1
          ? models[0]
          : !started
            ? blank(defaultId)
            : undefined;
    if (!model)
      throw new WorkspaceError(
        "MODEL_REQUIRED",
        "Specify modelId from sculta_models list, or create a model first.",
      );
    return { model, revision: at ?? model.view.revision };
  }
  async spec(signal: AbortSignal) {
    return this.withVersion(undefined, signal, async (entry, version) => {
      const { summary } = await run(
        entry,
        { history: [], command: { kind: "inspect", action: "spec" } },
        signal,
      );
      signal.throwIfAborted();
      if (!summary.trim()) throw new EngineError("runtime", "Sculta language reference unavailable");
      return { version, summary };
    });
  }
  async usingEngine<T>(
    target: Target,
    signal: AbortSignal,
    operation: (entry: string, version: string) => Promise<T>,
  ) {
    const { model, revision } = target;
    const pin = revision === model.view.revision ? model.view.version : snapshot(model, revision).version;
    return this.withVersion(pin ?? undefined, signal, operation);
  }
  private async withVersion<T>(
    pin: string | undefined,
    signal: AbortSignal,
    operation: (entry: string, version: string) => Promise<T>,
  ) {
    const lease = randomUUID();
    const { entry, version } = await this.versions.resolve(pin);
    signal.throwIfAborted();
    this.versions.pin(lease, version);
    try {
      return await operation(entry, version);
    } finally {
      this.versions.pin(lease, undefined);
    }
  }
  async compute(target: Target, command: Command, signal: AbortSignal) {
    const { history } = snapshot(target.model, target.revision);
    return this.usingEngine(target, signal, async (entry, version) => {
      const result = await run(entry, { history, command }, signal);
      signal.throwIfAborted();
      const modification = command.kind === "eval" || command.kind === "tx";
      return {
        ...result,
        version,
        modelId: target.model.view.modelId,
        revision: target.revision + Number(modification),
      };
    });
  }
  async details(target: Target, offset: number, signal: AbortSignal): Promise<Details> {
    const page = pages(target.model, offset);
    const { parts, empty, history } = snapshot(target.model, target.revision);
    const fallback = { ...page, parts: [...parts], formats: [], partFormats: [] };
    if (empty) return fallback;
    try {
      return await this.usingEngine(target, signal, async (entry, version) => {
        const support = this.#support.get(version) ?? (await capabilities(entry, signal));
        this.#support.set(version, support);
        const enabled = await this.blender?.settings({ action: "status" }, signal);
        const actual = parts.length
          ? parts
          : (await run(entry, { history, command: { kind: "inspect", action: "scene" } }, signal)).parts;
        const formats = (native: readonly string[]) => {
          const options = [...native];
          if (enabled?.ready && native.includes("glb")) {
            if (enabled.fbx ?? enabled.blend === undefined) options.push("fbx");
            if (enabled.blend && support.scene.includes("glb")) options.push("blend");
          }
          return options;
        };
        return {
          ...page,
          parts: [...actual],
          formats: formats(support.scene),
          partFormats: formats(support.part),
        };
      });
    } catch (error) {
      if (!(error instanceof Error) || signal.aborted) throw error;
      return fallback;
    }
  }
  async preview(
    session: Session,
    selection: { readonly modelId: string; readonly revision: number },
    signal: AbortSignal,
  ) {
    const target = this.target(session, selection.modelId, selection.revision);
    if (snapshot(target.model, target.revision).empty) throw new EngineError("geometry", "Empty revision");
    return this.schedule(session, { signal }, async (joined) => {
      const { bytes, statistics } = await this.compute(target, { kind: "preview" }, joined);
      findModel(this.handle.stateOf(session).models, selection.modelId);
      if (!bytes) throw new EngineError("geometry", "Preview unavailable");
      return { glb: bytes, statistics };
    });
  }
}
