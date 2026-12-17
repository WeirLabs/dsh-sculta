import { z } from "zod";

export const failureCode = z.enum([
  "INPUT",
  "VERSION",
  "REPLAY",
  "SCOPE",
  "LIMIT",
  "UNSUPPORTED",
  "CONSENT",
  "PROCESS",
  "VERIFY",
  "WRITE",
]);
export type FailureCode = z.infer<typeof failureCode>;

export class BlendError extends Error {
  override readonly name = "BlendError";
  constructor(
    readonly code: FailureCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

export function unreachable(value: never): never {
  throw new BlendError("INPUT", `Unexpected variant: ${typeof value}`);
}
