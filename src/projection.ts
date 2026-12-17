import { z } from "zod";
import { commandEnd, commandStart, unconfirmed } from "./commands.js";
import { EngineError } from "./engine/protocol.js";
import { defaultId, eventSchema, legacy, type Model, type Mutation, modelSchema, mutate } from "./models.js";
import { queries } from "./tool-schema.js";
import { modelId, projectionKey, workspaceView } from "./workspace-api.js";

export interface Session {
  readonly id: string;
}
export interface Handle {
  stateOf(session: Session): Scene;
}
interface Event {
  readonly type: string;
  readonly data: unknown;
}
const toolNames = z.enum(["sculta_eval", "sculta_tx", "sculta_export", "sculta_models", "sculta_create"]);
const call = z.object({ callId: z.string(), name: toolNames, arguments: z.string().optional() });
const result = z.object({
  message: z.object({
    toolCallId: z.string(),
    isError: z.boolean().optional(),
    content: z.array(z.unknown()).optional(),
  }),
  meta: z.unknown().optional(),
});
const text = z.object({ type: z.literal("text"), text: z.string() });
const waiting = z
  .object({ id: z.string(), source: z.union([toolNames, z.literal("panel")]), target: z.string().nullable() })
  .readonly();
const stateSchema = z
  .object({
    models: z.array(modelSchema).readonly(),
    view: workspaceView,
    started: z.boolean(),
    pending: z.array(waiting).readonly(),
  })
  .readonly();
export type Scene = z.infer<typeof stateSchema>;
export const receipt = z.object({ workspace: z.literal(1), event: eventSchema });
function decode(s: string | undefined): unknown {
  if (!s) return;
  try {
    return JSON.parse(s);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
}
function eventFor(source: z.infer<typeof waiting>["source"], meta: unknown): Mutation | undefined {
  const parsed = receipt.safeParse(meta);
  if (!parsed.success) {
    const old = legacy.safeParse(meta);
    if (!old.success || source !== `sculta_${old.data.sculta.change.kind}`) return;
    return { kind: "edit", modelId: defaultId, record: old.data.sculta };
  }
  const { event } = parsed.data;
  if (source === "sculta_create") return event.kind === "create" ? event : undefined;
  switch (event.kind) {
    case "edit":
      return source === `sculta_${event.record.change.kind}` ? event : undefined;
    case "export":
      return source === "panel" || source === "sculta_export" ? event : undefined;
    case "delete":
    case "create":
    case "duplicate":
    case "rename":
      return source === "panel" || source === "sculta_models" ? event : undefined;
    default:
      return event satisfies never;
  }
}
function project(
  state: Scene,
  pending: Scene["pending"],
  update?: {
    readonly change?: Mutation | undefined;
    readonly target: string | null;
    readonly error: string | null;
  },
): Scene {
  let models = state.models;
  let error = update?.error ?? null;
  let serial = state.view.serial;
  const event = update?.change;
  if (event) {
    try {
      if (event.kind === "edit" && event.modelId === defaultId && state.started && !models.length)
        throw new EngineError("runtime", "Deleted model");
      models = mutate(models, event);
      serial++;
    } catch (cause) {
      if (!(cause instanceof EngineError)) throw cause;
      error = event.kind === "export" ? unconfirmed : cause.message;
    }
  }
  const target = update?.target;
  const shown = models.map((m: Model) => {
    const busy = pending.some((p) => p.target === m.view.modelId);
    const issue = target === m.view.modelId ? error : m.view.error;
    return { ...m.view, busy, error: issue };
  });
  const stored = models.map((m, i) => {
    const view = shown[i];
    return view && view.error !== m.view.error ? { ...m, view: { ...m.view, error: view.error } } : m;
  });
  return {
    models: stored,
    pending,
    started: state.started || models.length > 0,
    view: { models: shown, error: shown.some((m) => m.modelId === target) ? null : error, serial },
  };
}
function fold(state: Scene, event: Event): Scene {
  const cmd = commandStart(event);
  if (cmd) return project(state, [...state.pending, { id: cmd, source: "panel", target: null }]);
  if (event.type === "tool/call") {
    const incoming = call.safeParse(event.data);
    if (!incoming.success) return state;
    const { callId: id, name: source } = incoming.data;
    const args = z
      .object({ modelId: z.unknown().optional(), action: z.unknown().optional() })
      .safeParse(decode(incoming.data.arguments)).data;
    if (source === "sculta_models" && queries.safeParse(args?.action).success) return state;
    const creating = source === "sculta_create" || (source === "sculta_models" && args?.action === "create");
    const target = creating
      ? null
      : args?.modelId !== undefined
        ? (modelId.safeParse(args.modelId).data ?? null)
        : state.models.length === 1
          ? (state.models[0]?.view.modelId ?? null)
          : null;
    return project(state, [...state.pending, { id, source, target }]);
  }
  if (!state.pending.length) return state;
  if (event.type === "turn/end") {
    const open = state.pending.filter((p) => p.source === "sculta_export");
    return project(
      state,
      state.pending.filter((p) => p.source === "panel"),
      open.length
        ? { target: open.length === 1 ? (open[0]?.target ?? null) : null, error: unconfirmed }
        : undefined,
    );
  }
  const done = commandEnd(event);
  const out = event.type === "tool/result" ? result.safeParse(event.data).data : undefined;
  const item = state.pending.find((p) =>
    p.source === "panel" ? p.id === done?.id : p.id === out?.message.toolCallId,
  );
  if (!item) return state;
  const failure = out?.message.isError || done?.text === null;
  const change = failure
    ? undefined
    : eventFor(item.source, done ? decode(done.text ?? undefined) : out?.meta);
  // The invoking panel owns its transient error and knows its exact target.
  const error =
    change || item.source === "panel"
      ? null
      : item.source === "sculta_export" && !failure
        ? unconfirmed
        : (text.safeParse(out?.message.content?.[0]).data?.text.slice(0, 512) ??
          "Sculta: change not committed");
  return project(
    state,
    state.pending.filter((p) => p !== item),
    { change, error, target: change?.modelId ?? item.target },
  );
}
export const projection = {
  key: projectionKey,
  stateVersion: 6,
  stateSchema,
  init: (): Scene => ({
    models: [],
    pending: [],
    started: false,
    view: { models: [], serial: 0, error: null },
  }),
  apply: fold,
  wire: { summary: false, viewSchema: workspaceView, view: (state: Scene) => state.view },
};
