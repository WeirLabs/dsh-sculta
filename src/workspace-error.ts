import { EngineError } from "./engine/protocol.js";

type Reason =
  | "MODEL_NOT_FOUND"
  | "MODEL_REQUIRED"
  | "MODEL_CHANGED"
  | "REVISION_CONFLICT"
  | "REVISION_NOT_FOUND"
  | "NAME_TAKEN";

// Keep the original domain error for panel callers. Tools add context at dispatch.
export class WorkspaceError extends EngineError {
  constructor(
    readonly reason: Reason,
    readonly detail: string,
  ) {
    super("runtime", detail);
  }
}
