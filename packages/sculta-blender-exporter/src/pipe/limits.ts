import { BlendError } from "../error.js";
import type { Call, Value } from "./index.js";

export type Site = Pick<Call, "step" | "line">;

export function fail(at: Site, reason: string, code: "LIMIT" | "INPUT" | "REPLAY" = "INPUT"): never {
  throw new BlendError(code, `Pipe step ${at.step}, line ${at.line}: ${reason}`);
}

export function isList(value: Value | undefined): value is readonly Value[] {
  return Array.isArray(value);
}

export function isCall(value: Value | undefined): value is Call {
  return typeof value === "object" && "op" in value;
}

// One budget spans all evals, even if subsequent edits discard their results.
export class Budget {
  private left = 500_000;

  spend(at: Site, count = 1) {
    this.left -= count;
    if (this.left < 0) fail(at, "expansion limit exceeded", "LIMIT");
  }

  depth(at: Site, depth: number) {
    if (depth > 96) fail(at, "nesting limit exceeded", "LIMIT");
  }

  // Bound the *expanded* graph too: one alias per line can double it each time.
  output(at: Site, value: Value, depth = 0) {
    this.depth(at, depth);
    this.spend(at, typeof value === "string" ? value.length + 1 : 1);
    if (isCall(value)) {
      for (const arg of value.args) this.output(value, arg, depth + 1);
      for (const arg of Object.values(value.kwargs)) this.output(value, arg, depth + 1);
    } else if (isList(value)) {
      for (const arg of value) this.output(at, arg, depth + 1);
    }
  }
}
