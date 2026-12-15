import { z } from "zod";
import { changeSchema, EngineError } from "./engine/index.js";
import { mutate } from "./models.js";
import { editTarget, exportAction, Operations, parseCommand } from "./operations.js";
import type { OutputContext, OutputExecution } from "./output/index.js";
import { pages, type Scenes } from "./scenes.js";
import { descriptions, inputs, type Operation, operations, outputs } from "./tool-schema.js";
import { versionRequest } from "./versions/index.js";
import { actions, fileRecord, modelId, revision } from "./workspace-api.js";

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
export interface ToolContext extends OutputContext {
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
  action: z.enum(["list", "history", "exports"]),
  modelId: modelId.optional(),
  offset: revision.default(0),
});
function metadata(kind: Operation, args: unknown, value: unknown) {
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
    case "models": {
      if (query.safeParse(args).success) return null;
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
    case "versions":
    case "inspect":
      return null;
    default:
      return kind satisfies never;
  }
}
export function registerTools(ctx: ToolContext, scenes: Scenes) {
  const workspace = new Operations(ctx, scenes);
  for (const kind of operations) {
    const toolName = `sculta_${kind}`;
    ctx.tools.register({
      name: toolName,
      parameters: inputs[kind],
      description: descriptions[kind],
      output: {
        schema:
          kind === "versions" || kind === "models" || kind === "export" ? outputs[kind] : outputs.geometry,
        render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }],
        presentationMeta: (args, value) => metadata(kind, args, value),
      },
      async execute(input, exec) {
        const { agent, callId } = exec;
        if (!agent) throw new EngineError("runtime", "A DSH session is required");
        const session = agent.session;
        const signal = AbortSignal.any([exec.signal, scenes.signal]);
        const approve = async (reason: string) => {
          const decision = await ctx.get("approval")?.request({ agent, toolName, callId, reason, signal });
          if (decision !== "allowed-once")
            throw new EngineError("runtime", "Action not authorized. Use the Sculta panel.");
        };
        switch (kind) {
          case "versions": {
            const request = versionRequest.parse(input);
            if (!["list", "check"].includes(request.action))
              await approve(
                `Sculta: ${request.action} ${request.version ?? "latest compatible version"} (profile-wide)`,
              );
            return scenes.versions.perform(request, signal);
          }
          case "models":
          case "export": {
            const q = kind === "models" ? query.safeParse(input).data : undefined;
            if (q) {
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
            const action = kind === "models" ? actions.parse(input) : exportAction(scenes, session, input);
            if (kind === "models" && action.action === "export")
              throw new EngineError("syntax", "Use sculta_export");
            if (action.action === "delete")
              await approve(`Delete ${action.name} (${action.modelId}) r${action.revision}?`);
            if (action.action === "export" && action.format === "fbx")
              await approve(
                `Run configured Blender for ${action.modelId} r${action.revision} ${action.part ?? "all"} → ${action.path}?`,
              );
            return scenes.schedule(session, { signal, callId }, async (joined) => {
              const { response } = await workspace.perform(
                { session, signal: joined, ...(exec.host && { host: exec.host }) },
                action,
              );
              return response.file ?? response;
            });
          }
          case "eval":
          case "tx":
          case "inspect": {
            const parsed = parseCommand(kind, input);
            const captured = editTarget(scenes, session, parsed);
            return scenes.schedule(session, { signal, callId }, async (joined) => {
              const target = kind === "inspect" ? captured : editTarget(scenes, session, parsed);
              if (target.model.view.modelId !== captured.model.view.modelId)
                throw new EngineError("runtime", "Model changed");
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
      },
    });
  }
}
