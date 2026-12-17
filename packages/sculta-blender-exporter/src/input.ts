import { z } from "zod";
import { BlendError } from "./error.js";

export const unit = z.enum(["m", "cm", "mm", "um", "in", "ft"]);
export type Unit = z.infer<typeof unit>;
export const metres = { m: 1, cm: 0.01, mm: 0.001, um: 1e-6, in: 0.0254, ft: 0.3048 } as const;
export const version = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
export const partName = z
  .string()
  .min(1)
  .max(128)
  .regex(/\S/)
  .regex(/^[^\p{Cc}]+$/u);
const code = z
  .string()
  .max(65536)
  .regex(/\S/)
  .refine((source) => {
    const executable = source.replace(/#[^\n]*|"[^"\n]*"|'[^'\n]*'/g, " ");
    return !/\b(?:load|import|load_scene|load_solid)\s*\(/i.test(executable);
  });
const step = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("eval"), code, unit: unit.optional() }),
    z
      .strictObject({
        kind: z.literal("tx"),
        action: z.enum(["checkpoint", "rollback", "undo", "reset"]),
        tag: partName.optional(),
      })
      .refine(({ action, tag }) => tag === undefined || action === "checkpoint" || action === "rollback"),
  ])
  .readonly();
export const history = z
  .strictObject({
    schemaVersion: z.literal(1),
    engineVersion: version,
    steps: z.array(step).min(1).max(2048).readonly(),
  })
  .refine(({ steps }) => steps.reduce((n, s) => n + ("code" in s ? s.code.length : 0), 0) <= 1048576)
  .readonly();
export type History = z.infer<typeof history>;
export type Step = History["steps"][number];
export type Source = string | History;
export const request = z
  .strictObject({ source: z.union([code, history]), part: partName.optional() })
  .readonly();
export type Request = z.infer<typeof request>;

export function parseRequest(input: unknown): Request {
  const parsed = request.safeParse(input);
  if (!parsed.success)
    throw new BlendError(
      "INPUT",
      "Expected bounded Pipe or a v1 history and optional part; file access is not supported.",
    );
  return parsed.data;
}
