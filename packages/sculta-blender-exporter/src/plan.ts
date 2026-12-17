import { z } from "zod";
import { partName, unit, version } from "./input.js";

const length = z.number().min(-1e12).max(1e12);
export const vector = z.tuple([length, length, length]).readonly();
export type Vec3 = z.infer<typeof vector>;
const axis = z.enum(["x", "y", "z"]);
const vertexIndex = z.int().min(0).max(99999);
const mesh = z
  .strictObject({
    vertices: z.array(vector).min(3).max(100000).readonly(),
    faces: z.array(z.array(vertexIndex).min(3).max(4096).readonly()).max(200000).readonly(),
  })
  .refine(({ vertices, faces }) =>
    faces.every((f) => new Set(f).size === f.length && f.every((i) => i < vertices.length)),
  )
  .readonly();
export type Mesh = z.infer<typeof mesh>;
export type Axis = z.infer<typeof axis>;
const count = z.int().min(2).max(256);
const positive = z.number().positive().max(1e12);
const modifier = z
  .discriminatedUnion("op", [
    z.strictObject({ op: z.enum(["cut", "add", "intersect"]), tool: mesh }),
    z.strictObject({ op: z.literal("array"), count, step: vector }),
    z.strictObject({ op: z.literal("radial"), count, axis, radius: positive }),
    z.strictObject({ op: z.literal("mirror"), axis }),
    z.strictObject({
      op: z.literal("bevel"),
      edges: z.enum(["vertical", "top_rim", "bottom_rim", "all", "sharp", "outer_rim"]),
      width: positive,
      segments: z.int().min(1).max(32),
    }),
    z.strictObject({
      op: z.enum(["shell", "solidify"]),
      thickness: positive,
      openTop: z.boolean(),
      offset: z.number().min(-1).max(1),
    }),
    z.strictObject({ op: z.literal("subsurf"), levels: z.int().min(1).max(4), crease: z.boolean() }),
    z.strictObject({ op: z.literal("revolve"), segments: z.int().min(3).max(128) }),
    z.strictObject({ op: z.enum(["twist", "bend", "taper"]), axis, amount: length }),
    z.strictObject({ op: z.literal("bisect"), normal: vector, offset: length, inner: z.boolean() }),
    z.strictObject({ op: z.literal("decimate"), ratio: z.number().positive().max(1) }),
    z.strictObject({ op: z.literal("remesh"), voxel: positive }),
  ])
  .readonly();
export type Modifier = z.infer<typeof modifier>;
export const partId = z
  .string()
  .regex(/^[a-f0-9]{24}$/)
  .brand<"PartId">();
export type PartId = z.infer<typeof partId>;
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
const operation = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const reason = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}]+$/u);
const origin = z
  .strictObject({ op: operation, step: z.int().positive(), line: z.int().positive() })
  .readonly();
const loss = z
  .strictObject({ op: operation, step: z.int().positive(), line: z.int().positive(), reason })
  .readonly();
export type Loss = z.infer<typeof loss>;
const transform = z.strictObject({ at: vector, rot: vector, scale: vector }).readonly();
export type Transform = z.infer<typeof transform>;
const member = { id: partId, name: partName };
const part = z
  .strictObject({
    ...member,
    groups: z.array(partName).max(32).readonly(),
    color: z.tuple([z.number(), z.number(), z.number(), z.number()]).readonly(),
    reference: mesh,
    base: mesh,
    modifiers: z.array(modifier).max(128).readonly(),
    transforms: z.array(transform).max(32).readonly(),
    origin: origin.optional(),
    loss: loss.optional(),
  })
  .refine(
    (p) =>
      p.reference.faces.length > 0 &&
      (p.base.faces.length > 0 || p.modifiers[0]?.op === "revolve") &&
      (!p.loss || (!p.modifiers.length && !p.transforms.length)),
  )
  .readonly();
export type Part = z.infer<typeof part>;
const info = { schemaVersion: z.literal(1), fingerprint: digest, engineVersion: version, unit };
export const planSchema = z
  .strictObject({ ...info, parts: z.array(part).min(1).max(256).readonly() })
  .refine((p) => new Set(p.parts.map((i) => i.id)).size === p.parts.length)
  .readonly();
export type Plan = z.infer<typeof planSchema>;
const operations = z.array(operation).max(128).readonly();
const preview = z
  .discriminatedUnion("state", [
    z.strictObject({ ...member, state: z.enum(["base", "editable"]), operations, origin: origin.optional() }),
    z.strictObject({ ...member, state: z.literal("needsBake"), operations, loss }),
  ])
  .readonly();
export const analysisSchema = z
  .strictObject({ ...info, parts: z.array(preview).min(1).max(256).readonly() })
  .readonly();
export type Analysis = z.infer<typeof analysisSchema>;
const result = z
  .discriminatedUnion("state", [
    z.strictObject({ ...member, state: z.enum(["base", "editable"]), operations }),
    z.strictObject({ ...member, state: z.literal("baked"), operations, loss }),
  ])
  .readonly();
export const reportSchema = z
  .strictObject({
    ...info,
    blenderVersion: version,
    allBaked: z.boolean(),
    parts: z.array(result).min(1).max(256).readonly(),
  })
  .refine((r) => r.allBaked === r.parts.every((p) => p.state === "baked"))
  .readonly();
export type Report = z.infer<typeof reportSchema>;
