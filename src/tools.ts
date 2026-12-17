import { z } from "zod";
import { changeSchema, EngineError } from "./engine/index.js";
import { mutate } from "./models.js";
import { editTarget, exportAction, Operations, parseCommand } from "./operations.js";
import type { OutputContext, OutputExecution } from "./output/index.js";
import { pages, type Scenes } from "./scenes.js";
import { operationKey, prepare, targetError } from "./tool-input.js";
import { type ToolEvents, ToolRepetition } from "./tool-repetition.js";
import { descriptions, inputs, type Operation, operations, outputs, queries } from "./tool-schema.js";
import { versionRequest } from "./versions/index.js";
import { actions, fileRecord, modelId, revision } from "./workspace-api.js";
import { WorkspaceError } from "./workspace-error.js";

interface Execution extends OutputExecution {
  readonly callId: string;
}
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly parameters: (typeof inputs)[Operation];
  readonly output: {
    readonly schema: (typeof outputs)[keyof typeof outputs];
    render(args: unknown, value: unknown): readonly { type: string; text: string }[];
    presentationMeta?(args: unknown, value: unknown): unknown;
  };
  execute(input: unknown, exec: Execution): Promise<unknown>;
}
export interface ToolContext extends OutputContext, ToolEvents {
  readonly tools: { register(tool: Tool): () => void };
  get(key: "approval"):
    | {
        request(req: {
          readonly agent: NonNullable<Execution["agent"]>;
          readonly callId: string;
          readonly reason: string;
          readonly toolName: string;
          readonly signal: AbortSignal;
        }): Promise<string>;
      }
    | undefined;
}
const edited = z.object({
  modelId,
  version: z.string(),
  revision,
  empty: z.boolean(),
  parts: z.array(z.string()),
});
const query = z.strictObject({
  action: queries,
  modelId: modelId.optional(),
  offset: revision.default(0),
});
function metadata(kind: Operation, raw: unknown, value: unknown) {
  const args = prepare(kind, raw);
  switch (kind) {
    case "eval":
    case "tx": {
      const { modelId, ...record } = edited.parse(value);
      const change = changeSchema.parse(parseCommand(kind, args).cmd);
      return { workspace: 1, event: { kind: "edit", modelId, record: { ...record, change } } };
    }
    case "export": {
      const file = fileRecord.parse(value);
      return { workspace: 1, event: { kind: "export", modelId: file.modelId, file } };
    }
    case "create":
    case "models": {
      if (queries.safeParse(args.action).success) return null;
      const action = actions.parse(args);
      const { modelId: id } = z.object({ modelId }).parse(value);
      switch (action.action) {
        case "create":
        case "rename":
          return { workspace: 1, event: { kind: action.action, modelId: id, name: action.name } };
        case "duplicate":
          return {
            workspace: 1,
            event: {
              kind: "duplicate",
              modelId: id,
              source: action.modelId,
              name: action.name,
              revision: action.revision,
            },
          };
        case "delete":
          return {
            workspace: 1,
            event: { kind: "delete", modelId: id, name: action.name, revision: action.revision },
          };
        case "export":
          throw new EngineError("syntax", "Use sculta_export");
        default:
          return action satisfies never;
      }
    }
    case "spec":
    case "list":
    case "versions":
    case "inspect":
      return null;
    default:
      return kind satisfies never;
  }
}
export function registerTools(ctx: ToolContext, scenes: Scenes) {
  const workspace = new Operations(ctx, scenes);
  const repetition = new ToolRepetition(ctx);
  for (const kind of operations) {
    const toolName = `sculta_${kind}`;
    ctx.tools.register({
      name: toolName,
      parameters: inputs[kind],
      description: descriptions[kind],
      output: {
        schema: kind === "eval" || kind === "tx" || kind === "inspect" ? outputs.geometry : outputs[kind],
        render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }],
        presentationMeta: (args, value) => metadata(kind, args, value),
      },
      async execute(raw, exec) {
        const { agent, callId } = exec;
        if (!agent) throw new EngineError("runtime", "A DSH session is required");
        const session = agent.session;
        const signal = AbortSignal.any([exec.signal, scenes.signal]);
        signal.throwIfAborted();
        return repetition.track(agent, operationKey(kind, raw), async () => {
          const input = prepare(
            kind,
            raw,
            (name) => !scenes.handle.stateOf(session).models.some((m) => m.view.name === name),
          );
          const approve = async (reason: string, lifetime = signal) => {
            const decision = await ctx
              .get("approval")
              ?.request({ agent, toolName, callId, reason, signal: lifetime });
            if (decision !== "allowed-once")
              throw new EngineError("runtime", "Action not authorized. Stop and wait for user approval.");
          };
          const execute = async () => {
            switch (kind) {
              case "spec":
                return scenes.schedule(session, { signal }, (joined) => scenes.spec(joined));
              case "list":
                return scenes.list(session, 0, signal);
              case "versions": {
                const request = versionRequest.parse(input);
                if (!["list", "check"].includes(request.action))
                  await approve(
                    `Sculta: ${request.action} ${request.version ?? "latest compatible version"} (profile-wide)`,
                  );
                return scenes.versions.perform(request, signal);
              }
              case "create":
              case "models":
              case "export": {
                if (kind === "models" && queries.safeParse(input.action).success) {
                  const q = query.parse(input);
                  if (q.action === "list") return scenes.list(session, q.offset, signal);
                  const { model } = scenes.target(session, q.modelId);
                  const page = pages(model, q.offset);
                  return {
                    modelId: model.view.modelId,
                    revision: model.view.revision,
                    ...(q.action === "history"
                      ? {
                          total: page.totalHistory,
                          history: page.history.map((h) => ({ ...h, version: h.version ?? "" })),
                        }
                      : { total: page.totalExports, exports: page.exports }),
                  };
                }
                const action =
                  kind === "export" ? exportAction(scenes, session, input) : actions.parse(input);
                if (action.action === "delete") {
                  const { modelId, name, revision } = action;
                  mutate(scenes.handle.stateOf(session).models, { kind: "delete", modelId, name, revision });
                  await approve(`Delete ${action.name} (${action.modelId}) r${action.revision}?`);
                }
                const source = { session, signal, ...(exec.host && { host: exec.host }) };
                const approval =
                  action.action === "export" && (action.format === "blend" || action.format === "fbx")
                    ? await scenes.reviews.tool(workspace, source, { action, approve })
                    : undefined;
                return scenes.schedule(
                  session,
                  { signal: approval?.signal ?? signal, callId },
                  async (joined) => {
                    const { response } = await workspace.perform(
                      { ...source, signal: joined, ...(approval && { grant: approval.grant }) },
                      action,
                    );
                    return response.file ?? response;
                  },
                );
              }
              case "eval":
              case "tx":
              case "inspect": {
                const parsed = parseCommand(kind, input);
                const captured = editTarget(scenes, session, parsed);
                return scenes.schedule(session, { signal, callId }, async (joined) => {
                  const target = kind === "inspect" ? captured : editTarget(scenes, session, parsed);
                  if (target.model.view.modelId !== captured.model.view.modelId)
                    throw new WorkspaceError(
                      "MODEL_CHANGED",
                      "The selected modelId changed. Confirm the model again.",
                    );
                  const result = await scenes.compute(target, parsed.cmd, joined);
                  if (parsed.cmd.kind === "tx" || parsed.cmd.kind === "eval")
                    mutate(scenes.handle.stateOf(session).models, {
                      kind: "edit",
                      modelId: result.modelId,
                      record: { ...result, change: parsed.cmd },
                    });
                  return result;
                });
              }
              default:
                return kind satisfies never;
            }
          };
          try {
            return await execute();
          } catch (error) {
            if (error instanceof WorkspaceError)
              throw targetError(kind, input, error, scenes.handle.stateOf(session));
            throw error;
          }
        });
      },
    });
  }
}
