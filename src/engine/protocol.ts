import { z } from "zod";
import { formats } from "../formats.js";
import { type PartStats, statistics } from "../preview.js";

export { formats };

export const commandName = z.string().trim().min(1).max(128);
export const evaluate = z.strictObject({
  kind: z.literal("eval"),
  code: z.string().max(65536).regex(/\S/),
  unit: z.enum(["m", "cm", "mm", "um", "in", "ft"]).optional(),
});
const tx = z
  .strictObject({
    kind: z.literal("tx"),
    action: z.enum(["checkpoint", "rollback", "undo", "reset"]),
    tag: commandName.optional(),
  })
  .refine(
    ({ action, tag }) => tag === undefined || action === "checkpoint" || action === "rollback",
    "Only checkpoint and rollback take a tag",
  );
const inspect = z
  .strictObject({
    kind: z.literal("inspect"),
    action: z.enum(["spec", "scene", "part", "lint"]),
    part: commandName.optional(),
  })
  .refine(
    ({ action, part }) => (action === "part") === (part !== undefined),
    "Supply a name only for part inspection",
  );
const output = z.strictObject({
  kind: z.literal("export"),
  format: z.enum(formats),
  part: commandName.optional(),
});
export const changeSchema = z.discriminatedUnion("kind", [evaluate, tx]).readonly();
const preview = z.strictObject({ kind: z.literal("preview") });
export const commandSchema = z
  .discriminatedUnion("kind", [evaluate, tx, inspect, output, preview])
  .readonly();
export type Command = z.infer<typeof commandSchema>;
export type Change = z.infer<typeof changeSchema>;
export const jobSchema = z.strictObject({
  entry: z.url({ protocol: /^file$/ }),
  discover: z.boolean().optional(),
  blend: z
    .strictObject({
      version: z.string(),
      history: z.array(changeSchema).readonly(),
      part: commandName.optional(),
    })
    .readonly()
    .optional(),
  request: z
    .strictObject({ history: z.array(changeSchema).readonly(), command: commandSchema })
    .readonly()
    .optional(),
});
export type Job = z.infer<typeof jobSchema>;
export const resultSchema = z.strictObject({
  summary: z.string().max(8192),
  empty: z.boolean(),
  parts: z.array(z.string()).readonly(),
  bytes: z.instanceof(Uint8Array).optional(),
  statistics,
});
export type Result = {
  readonly summary: string;
  readonly empty: boolean;
  readonly parts: readonly string[];
  readonly bytes?: Uint8Array;
  readonly statistics?: readonly PartStats[] | undefined;
};
const supported = z.array(z.enum(formats)).readonly();
export const probeSchema = resultSchema.omit({ bytes: true, statistics: true }).extend({
  capabilities: z.strictObject({ scene: supported, part: supported }).readonly(),
});
export type ProbeResult = z.infer<typeof probeSchema>;
export class EngineError extends Error {
  constructor(
    readonly code: "runtime" | "resource" | "geometry" | "syntax",
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}
export function assertNever(value: never): never {
  throw new EngineError("runtime", `Unsupported command: ${value}`);
}
