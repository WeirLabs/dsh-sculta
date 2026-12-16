import { z } from "zod";
import { exportFormats } from "./formats.js";

// Session history predates the Studio bundle name. Keep its persisted key stable.
export const projectionKey = "dsh-sculta";
export const modelId = z.string().regex(/^(?:default|[a-f0-9-]{36})$/);
export const name = z
  .string()
  .trim()
  .normalize()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
export const revision = z.int().nonnegative();
export const modelView = z
  .object({
    modelId,
    name,
    revision,
    version: z.string().nullable(),
    empty: z.boolean(),
    busy: z.boolean(),
    error: z.string().nullable(),
    parts: z.array(z.string()).readonly(),
  })
  .readonly();
export const workspaceView = z
  .object({ models: z.array(modelView).readonly(), error: z.string().nullable(), serial: revision })
  .readonly();
export type ModelView = z.infer<typeof modelView>;
export type WorkspaceView = z.infer<typeof workspaceView>;
export const fileRecord = z
  .object({
    modelId,
    revision,
    path: z.string().min(1).max(1024),
    format: z.enum(exportFormats),
    part: z.string().optional(),
    bytes: z.int().positive(),
  })
  .readonly();
export const historyEntry = z
  .object({ revision, version: z.string().nullable(), empty: z.boolean(), action: z.string() })
  .readonly();
export const details = z
  .object({
    history: z.array(historyEntry),
    exports: z.array(fileRecord),
    formats: z.array(z.string()),
    partFormats: z.array(z.string()),
    parts: z.array(z.string()),
    totalHistory: revision,
    totalExports: revision,
  })
  .readonly();
export type Details = z.infer<typeof details>;
export const exportFields = {
  format: z.enum(exportFormats),
  part: z.string().min(1).max(128).optional(),
  path: z.string().min(1).max(1024),
};
export const actions = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), name }),
  z.strictObject({ action: z.literal("rename"), modelId, name }),
  z.strictObject({ action: z.literal("duplicate"), modelId, name, revision }),
  z.strictObject({ action: z.literal("delete"), modelId, revision, name }),
  z.strictObject({
    action: z.literal("export"),
    modelId,
    revision,
    ...exportFields,
  }),
]);
export type Action = z.infer<typeof actions>;
export const actionResult = z.object({ modelId, revision, file: fileRecord.optional() });
export type ActionResult = z.infer<typeof actionResult>;
export const blenderInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("clear") }),
  z.strictObject({ action: z.literal("configure"), path: z.string().min(1).max(4096) }),
]);
export const blenderStatus = z.object({
  ready: z.boolean(),
  version: z.string().nullable(),
  error: z.string().nullable(),
});
export type BlenderStatus = z.infer<typeof blenderStatus>;
export type BlenderInput = z.infer<typeof blenderInput>;
