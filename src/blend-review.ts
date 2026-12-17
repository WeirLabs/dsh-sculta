import { createHash, randomUUID } from "node:crypto";
import {
  type Analysis,
  type PartId,
  preview,
  receipt,
  withDeviations,
} from "../packages/sculta-blender-exporter/src/core.js";
import { blendPlan, EngineError } from "./engine/index.js";
import { inspectFbx } from "./fbx-review.js";
import { findModel, snapshot } from "./models.js";
import type { Caller, Operations } from "./operations.js";
import { preflight, publishExport } from "./output/index.js";
import type { Session } from "./projection.js";
import type { Action, BlendRequest, BlendReview, FbxRequest, FbxReview } from "./workspace-api.js";

type Export = Extract<Action, { action: "export" }>;
type Selection = BlendRequest | Export;
export type BlendGrant = { readonly key: string; readonly session: Session; readonly expires: number };
type Ticket = { readonly id: string; readonly grant: BlendGrant };
type Facts = { readonly key: string; readonly ids: readonly PartId[]; readonly expires: number };
const lifetime = 5 * 60 * 1000;
function hash(data: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}
function losses(analysis: Analysis) {
  const affected = analysis.parts.flatMap((p) =>
    "loss" in p ? [{ name: p.name, id: p.id, ...p.loss }] : [],
  );
  if (!affected.length) return "No baking requested.";
  const warning = affected.length === analysis.parts.length ? "ALL PARTS STATIC" : "Bake to static mesh";
  const text = `${warning} (lose all modifiers on listed parts): ${JSON.stringify(affected)}`;
  if (text.length > 3000)
    throw new EngineError("resource", "Loss list is too long. Choose a smaller selection.");
  return text;
}
function denied(analysis: Analysis): never {
  throw new EngineError(
    "geometry",
    `SCULTA_BLEND_CONSENT: ${losses(analysis)} No file created. Review losses and select allowBake IDs before a new confirmation.`,
  );
}
function changed(format: Export["format"] = "blend"): never {
  throw new EngineError(
    "runtime",
    `SCULTA_${format.toUpperCase()}_CHANGED: Review this selection again before exporting.`,
  );
}

// Short-lived, session-local approvals and observations. No geometry or authorization enters the projection.
export class BlendReviews {
  private readonly tickets = new WeakMap<Session, Ticket>();
  private readonly observed = new WeakMap<Session, Facts>();
  private readonly approved = new WeakSet<BlendGrant>();
  close(session: Session) {
    this.tickets.delete(session);
    this.observed.delete(session);
  }
  private async inspect(workspace: Operations, source: Caller, input: Selection) {
    const { scenes, ctx } = workspace;
    const { session, signal } = source;
    const { modelId, revision, part, path, allowBake = [] } = input;
    const target = scenes.target(session, modelId, revision);
    const { history, empty, version } = snapshot(target.model, revision);
    if (empty || !version) throw new EngineError("geometry", "An exact, nonempty revision is required.");
    const destination = await preflight(ctx, source, input);
    const blender = scenes.blender;
    const status = await blender?.settings({ action: "status" }, signal);
    if (!blender || !status?.blend || !status.version)
      throw new EngineError(
        "runtime",
        status?.error ?? "Configure and test BLEND in Blender settings first.",
      );
    const identity = await blender.identity(signal);
    const raw = await scenes.usingEngine(target, signal, (entry, bound) => {
      if (bound !== version) throw new EngineError("runtime", "The original Sculta engine is unavailable.");
      return blendPlan(entry, { version, history, part }, signal);
    });
    signal.throwIfAborted();
    const key = hash([modelId, revision, part, path, destination, identity, status.version, raw.fingerprint]);
    const cached = this.observed.get(session);
    const old = cached?.key === key && cached.expires > Date.now() ? cached.ids : [];
    const plan = withDeviations(raw, old, identity);
    const analysis = preview(plan);
    if (JSON.stringify(analysis).length > 32768)
      throw new EngineError("resource", "Review is too large. Export one part.");
    const required = new Set(plan.parts.filter((p) => p.loss).map((p) => p.id));
    if (allowBake.some((id) => !required.has(id)) || new Set(allowBake).size !== allowBake.length)
      throw new EngineError(
        "syntax",
        "SCULTA_INVALID_ARGUMENTS sculta_export: use only allowBake IDs from this review. Not executed.",
      );
    const ready = required.size === allowBake.length;
    const grant = { key: hash([key, analysis, allowBake]), session, expires: Date.now() + lifetime };
    return {
      analysis,
      plan,
      ready,
      grant,
      identity,
      blender,
      version: status.version,
      key,
      old,
      destination,
    };
  }
  async panel(workspace: Operations, source: Caller, input: BlendRequest): Promise<BlendReview> {
    this.tickets.delete(source.session);
    const { analysis, version, grant, ready } = await this.inspect(workspace, source, input);
    const result = { analysis, blenderVersion: version };
    if (!ready) return result;
    return { ...result, ticket: this.issue(grant) };
  }
  private issue(grant: BlendGrant) {
    const id = randomUUID();
    this.tickets.set(grant.session, { id, grant });
    return id;
  }
  async fbxPanel(workspace: Operations, source: Caller, input: FbxRequest): Promise<FbxReview> {
    this.tickets.delete(source.session);
    const { key, version } = await inspectFbx(workspace, source, input);
    const ticket = this.issue({ key, session: source.session, expires: Date.now() + lifetime });
    return { ticket, blenderVersion: version };
  }
  async tool(
    workspace: Operations,
    source: Caller,
    request: {
      readonly action: Export;
      readonly approve: (reason: string, signal: AbortSignal) => Promise<void>;
    },
  ) {
    const { action, approve } = request;
    const { session, signal } = source;
    const { grant, version, approvalSignal, detail } = await workspace.scenes.schedule(
      session,
      { signal },
      async (joined) => {
        const caller = { ...source, signal: joined };
        if (action.format === "fbx") {
          const { key, version } = await inspectFbx(workspace, caller, action);
          const grant = { key, session, expires: Date.now() + lifetime };
          return { grant, version, approvalSignal: joined, detail: "Static mesh only." };
        }
        const state = await this.inspect(workspace, caller, action);
        if (!state.ready) denied(state.analysis);
        return {
          grant: state.grant,
          version: state.version,
          approvalSignal: joined,
          detail: losses(state.analysis),
        };
      },
    );
    const { modelId, revision, part, path, format } = action;
    const reason = `Run configured Blender ${version} once for ${format.toUpperCase()}: ${modelId} r${revision}, ${part ? JSON.stringify(part) : "all parts including hidden"} → ${JSON.stringify(path)}? ${detail}`;
    if (reason.length > 4000)
      throw new EngineError("resource", "Approval details are too long. Select a smaller scope.");
    await approve(reason, approvalSignal);
    approvalSignal.throwIfAborted();
    this.approved.add(grant);
    return { grant, signal: approvalSignal };
  }
  private consume(source: Caller, input: Export) {
    if (source.grant) {
      if (input.ticket || !this.approved.delete(source.grant)) changed(input.format);
      return source.grant;
    }
    const ticket = this.tickets.get(source.session);
    this.tickets.delete(source.session);
    if (!ticket || input.ticket !== ticket.id) changed(input.format);
    return ticket.grant;
  }
  async fbx(workspace: Operations, source: Caller, input: Export) {
    const grant = this.consume(source, input);
    if (grant.session !== source.session || grant.expires <= Date.now()) changed("fbx");
    const { key, identity, blender, destination } = await inspectFbx(workspace, source, input);
    if (grant.key !== key || grant.expires <= Date.now()) changed("fbx");
    return {
      destination,
      async convert(glb: Uint8Array) {
        if (grant.expires <= Date.now()) changed("fbx");
        const bytes = await blender.convert(glb, identity, source.signal);
        if ((await blender.identity(source.signal, "fbx")) !== identity || grant.expires <= Date.now())
          changed("fbx");
        return bytes;
      },
    };
  }
  async deliver(workspace: Operations, source: Caller, input: Export) {
    const { session, signal } = source;
    const grant = this.consume(source, input);
    if (grant.session !== session || grant.expires <= Date.now()) changed();
    const state = await this.inspect(workspace, source, input);
    const { plan, blender, identity, old, key, destination } = state;
    if (!state.ready || grant.key !== state.grant.key || grant.expires <= Date.now()) changed();
    const { modelId, revision, part, path } = input;
    findModel(workspace.scenes.handle.stateOf(session).models, modelId);
    const result = await blender.project(plan, identity, signal);
    signal.throwIfAborted();
    if (result.version !== state.version || (await blender.identity(signal)) !== identity) changed();
    if (result.deviations.length) {
      const revised = withDeviations(plan, result.deviations, identity);
      this.observed.set(session, {
        key,
        ids: [...old, ...result.deviations],
        expires: Date.now() + lifetime,
      });
      denied(preview(revised));
    }
    const blend = receipt(plan, result.version);
    const file = {
      modelId,
      revision,
      path,
      format: "blend" as const,
      ...(part && { part }),
      bytes: result.bytes.length,
      blend,
    };
    findModel(workspace.scenes.handle.stateOf(session).models, modelId);
    if (grant.expires <= Date.now()) changed();
    await publishExport(workspace.ctx, source, {
      format: "blend",
      path,
      bytes: result.bytes,
      expectedTarget: destination,
    });
    return { event: { kind: "export", modelId, file } as const, response: { modelId, revision, file } };
  }
}
