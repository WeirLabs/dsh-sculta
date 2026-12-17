import { z } from "zod";
import { analysisSchema, partId, reportSchema } from "../packages/sculta-blender-exporter/src/plan.js";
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
    blend: reportSchema.optional(),
  })
  .refine((file) => (file.format === "blend") === (file.blend !== undefined))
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
  allowBake: z
    .array(partId)
    .min(1)
    .max(256)
    .refine((a) => new Set(a).size === a.length)
    .readonly()
    .optional(),
};
const ticket = z.uuid();
export const fbxRequest = z
  .strictObject({
    modelId,
    revision,
    format: z.literal("fbx"),
    path: exportFields.path,
    part: exportFields.part,
  })
  .readonly();
export const fbxReview = z.strictObject({ ticket, blenderVersion: z.string() }).readonly();
export type FbxRequest = z.infer<typeof fbxRequest>;
export type FbxReview = z.infer<typeof fbxReview>;
export const blendRequest = z
  .strictObject({ modelId, revision, ...exportFields, format: z.literal("blend") })
  .readonly();
export type BlendRequest = z.infer<typeof blendRequest>;
export const blendReview = z
  .strictObject({ analysis: analysisSchema, blenderVersion: z.string(), ticket: ticket.optional() })
  .readonly();
export type BlendReview = z.infer<typeof blendReview>;
export const actions = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), name }),
  z.strictObject({ action: z.literal("rename"), modelId, name }),
  z.strictObject({ action: z.literal("duplicate"), modelId, name, revision }),
  z.strictObject({ action: z.literal("delete"), modelId, revision, name }),
  z
    .strictObject({
      action: z.literal("export"),
      modelId,
      revision,
      ...exportFields,
      ticket: ticket.optional(),
    })
    .refine((e) => e.format === "blend" || e.allowBake === undefined, { path: ["allowBake"] })
    .refine((e) => e.ticket === undefined || e.format === "blend" || e.format === "fbx", {
      path: ["ticket"],
      message: "Only Blender exports accept a panel review ticket",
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
  fbx: z.boolean().optional(),
  blend: z.boolean().optional(),
  version: z.string().nullable(),
  error: z.string().nullable(),
});
export type BlenderStatus = z.infer<typeof blenderStatus>;
export type BlenderInput = z.infer<typeof blenderInput>;
