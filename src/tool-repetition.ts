import type { Session } from "./projection.js";
import { ToolDiagnostic } from "./tool-input.js";

type Agent = { readonly session: Session };
type Failure = { signature: string; count: number };
type Step = { agent: Agent; turn: number; messages: readonly { source: { kind: string } }[] };
export interface ToolEvents {
  on(
    name: "agent/pre-step",
    listener: (step: Step, next: () => Promise<unknown>) => Promise<unknown>,
  ): unknown;
  on(name: "session/disposed", listener: (session: Session) => void): unknown;
}

// Only retain bounded logical keys and failure classes, never user-supplied values.
export class ToolRepetition {
  private readonly sessions = new WeakMap<Session, WeakMap<Agent, Map<string, Failure>>>();

  constructor(ctx: ToolEvents) {
    const turns = new WeakMap<Agent, number>();
    ctx.on("agent/pre-step", ({ agent, turn, messages }, next) => {
      if (turns.get(agent) !== turn || messages.some((message) => message.source.kind === "user")) {
        this.sessions.get(agent.session)?.delete(agent);
        turns.set(agent, turn);
      }
      return next();
    });
    ctx.on("session/disposed", (session) => this.sessions.delete(session));
  }

  async track(agent: Agent, key: string, execute: () => Promise<unknown>) {
    const agents = this.sessions.get(agent.session) ?? new WeakMap<Agent, Map<string, Failure>>();
    this.sessions.set(agent.session, agents);
    const failures = agents.get(agent) ?? new Map<string, Failure>();
    agents.set(agent, failures);
    try {
      const result = await execute();
      failures.delete(key);
      return result;
    } catch (error) {
      const previous = failures.get(key);
      if (!(error instanceof ToolDiagnostic)) {
        failures.delete(key);
        throw error;
      }
      const count = previous?.signature === error.signature ? Math.min(previous.count + 1, 3) : 1;
      failures.set(key, { signature: error.signature, count });
      if (count === 3) error.message = `Repeated error: ${error.repeat} ${error.message}`;
      throw error;
    }
  }
}
