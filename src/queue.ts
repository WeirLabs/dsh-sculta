import type { Handle, Session } from "./projection.js";
import { WorkspaceError } from "./workspace-error.js";

// A tool returns before DSH commits its result. Keep the next writer behind
// that commit, while allowing the execution pipeline to receive the result.
export class SessionQueue {
  readonly #tails = new Map<string, Promise<void>>();
  readonly #lifetime = new AbortController();
  readonly #controllers = new Map<string, AbortController>();
  readonly #barriers = new Map<string, { readonly id: string; readonly release: () => void }>();
  constructor(readonly handle: Handle) {}
  get signal() {
    return this.#lifetime.signal;
  }
  notify(session: Session) {
    const gate = this.#barriers.get(session.id);
    if (gate && !this.handle.stateOf(session).pending.some((p) => p.source !== "panel" && p.id === gate.id))
      gate.release();
  }
  close(session: Session) {
    this.#controllers.get(session.id)?.abort();
    this.#controllers.delete(session.id);
    this.#barriers.get(session.id)?.release();
  }
  dispose() {
    this.#lifetime.abort();
    for (const gate of this.#barriers.values()) gate.release();
  }
  async schedule<T>(
    session: Session,
    request: { readonly signal: AbortSignal; readonly callId?: string },
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = this.#controllers.get(session.id) ?? new AbortController();
    this.#controllers.set(session.id, controller);
    const joined = AbortSignal.any([request.signal, this.signal, controller.signal]);
    const previous = this.#tails.get(session.id) ?? Promise.resolve();
    const result = previous.then(() => {
      joined.throwIfAborted();
      return operation(joined);
    });
    const finish = () => this.hold(session, request.callId);
    const tail = result.then(finish, finish).finally(() => {
      if (this.#tails.get(session.id) === tail) this.#tails.delete(session.id);
    });
    this.#tails.set(session.id, tail);
    return result;
  }
  private hold(session: Session, id?: string) {
    if (!id || !this.#controllers.has(session.id) || this.signal.aborted) return;
    if (!this.handle.stateOf(session).pending.some((p) => p.source !== "panel" && p.id === id)) return;
    return new Promise<void>((resolve) => {
      const release = () => {
        this.#barriers.delete(session.id);
        resolve();
      };
      this.#barriers.set(session.id, { id, release });
    });
  }
}
export function expectRevision(actual: number, expected?: number) {
  if (expected !== undefined && expected !== actual)
    throw new WorkspaceError(
      "REVISION_CONFLICT",
      `Stale revision: expected ${expected}, current ${actual}. Refresh before editing.`,
    );
}
