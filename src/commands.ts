import { z } from "zod";

const name = "sculta-workspace";
export const unconfirmed =
  "SCULTA_UNCONFIRMED: Session receipt unavailable. Check the workspace and export destination before retrying.";
const commandId = z.string().regex(/^cmd-[0-9a-f]{8}-[1-9]\d*$/);
const run = z.strictObject({
  commandId,
  name: z.literal(name),
  source: z.strictObject({ kind: z.literal("user") }),
});
const done = z.strictObject({ commandId, kind: z.enum(["success", "error"]), text: z.string() });

type Event = { readonly type: string; readonly data: unknown };

export function commandStart(event: Event): string | undefined {
  return event.type === "command/run" ? run.safeParse(event.data).data?.commandId : undefined;
}

// DSH only records the command name on run. The projection must pair on id.
export function commandEnd(event: Event): { id: string; text: string | null } | undefined {
  if (event.type !== "command/done") return;
  const result = done.safeParse(event.data).data;
  if (!result) return;
  return { id: result.commandId, text: result.kind === "success" ? result.text : null };
}

type Session = { readonly id: string };
type Agent = { readonly session: Session };
type Operation = (session: Session, signal: AbortSignal) => Promise<string>;
type Result = { readonly kind: "success" | "error"; readonly text: string };
type Handler = (invocation: {
  readonly agent: Agent;
  readonly signal: AbortSignal;
  readonly rawInput: string;
  readonly attachments: readonly unknown[];
}) => Promise<Result>;

export interface CommandContext {
  readonly agents: { get(id: string): Agent | undefined };
  readonly commands: {
    register(definition: {
      readonly name: string;
      readonly description: string;
      readonly recordInput: false;
      readonly handler: Handler;
    }): () => void;
    find(agent: Agent, name: string): { readonly handler: Handler } | undefined;
    execute(
      agent: Agent,
      line: string,
      attachments: readonly never[],
      signal: AbortSignal,
    ): Promise<{ readonly result: Result } | undefined>;
  };
}

export function registerCommands(ctx: CommandContext) {
  // DSH passes the exact signal to the handler. A fresh host-only object is a
  // one-shot capability that cannot be serialized into a slash command or log.
  const pending = new WeakMap<
    AbortSignal,
    { readonly agent: Agent; readonly invoke: () => Promise<string> }
  >();
  const handler: Handler = async ({ agent, signal, rawInput, attachments }) => {
    const request = pending.get(signal);
    if (!request || request.agent !== agent || rawInput !== "" || attachments.length) {
      return { kind: "error", text: "Use the Sculta workspace panel." };
    }
    pending.delete(signal);
    return { kind: "success", text: await request.invoke() };
  };
  ctx.commands.register({ name, description: "Sculta workspace (panel only)", recordInput: false, handler });

  return async (sessionId: string, signal: AbortSignal, operation: Operation): Promise<string> => {
    signal.throwIfAborted();
    const agent = ctx.agents.get(sessionId);
    if (!agent || agent.session.id !== sessionId || ctx.commands.find(agent, name)?.handler !== handler) {
      throw new DOMException("Sculta workspace unavailable for this session.", "InvalidStateError");
    }
    // Cancelling execute races the handler and logs an early failure even if
    // publication already succeeded. Let the operation own cancellation instead.
    const key = new AbortController().signal;
    let completed: string | undefined;
    pending.set(key, {
      agent,
      invoke: async () => {
        signal.throwIfAborted();
        if (ctx.agents.get(sessionId) !== agent) throw new DOMException("Session closed.", "AbortError");
        completed = await operation(agent.session, signal);
        return completed;
      },
    });
    try {
      const execution = await ctx.commands.execute(agent, `/${name}`, [], key);
      if (execution?.result.kind !== "success" || execution.result.text !== completed) {
        throw new DOMException("Sculta command rejected.", "InvalidStateError");
      }
      return execution.result.text;
    } catch (error) {
      if (completed !== undefined) throw new DOMException(unconfirmed, "InvalidStateError");
      throw error;
    } finally {
      pending.delete(key);
    }
  };
}
