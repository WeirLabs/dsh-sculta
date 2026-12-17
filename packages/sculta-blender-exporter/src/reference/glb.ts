import { z } from "zod";
import { BlendError } from "../error.js";
import { partName, unit, version } from "../input.js";
import { vector } from "../plan.js";

const index = z.int().nonnegative();
const n = z.number();
const zero = z.literal(0);
const tuple = z.tuple([n, n, n, n]).readonly();
const node = z
  .strictObject({
    name: partName,
    mesh: index.optional(),
    children: z.array(index).optional(),
    extras: z.unknown().optional(),
    translation: vector.optional(),
    scale: vector.optional(),
    rotation: tuple.optional(),
    matrix: z
      .tuple([n, n, n, zero, n, n, n, zero, n, n, n, zero, n, n, n, z.literal(1)])
      .readonly()
      .optional(),
  })
  .refine((v) => !v.matrix || !(v.rotation || v.translation || v.scale))
  .readonly();
export type Node = z.infer<typeof node>;
const primitive = z
  .strictObject({
    attributes: z.strictObject({
      POSITION: index,
      NORMAL: index.optional(),
      TEXCOORD_0: index.optional(),
      TANGENT: index.optional(),
    }),
    mode: z.literal(4).optional(),
    indices: index,
    material: index.optional(),
  })
  .readonly();
const accessor = z
  .object({
    bufferView: index,
    byteOffset: index.default(0),
    count: z.int().positive(),
    componentType: z.literal([5121, 5123, 5125, 5126]),
    type: z.enum(["SCALAR", "VEC2", "VEC3", "VEC4"]),
    sparse: z.never().optional(),
    normalized: z.literal(false).optional(),
  })
  .readonly();
const view = z
  .object({
    buffer: zero,
    byteLength: z.int().positive(),
    byteOffset: index.default(0),
    byteStride: z.int().min(4).max(252).multipleOf(4).optional(),
  })
  .readonly();
// Only the self-contained triangle profile emitted by Sculta. No image, external
// buffer, morph, skin, animation or geometry-changing extension is resolved.
const document = z.strictObject({
  asset: z.object({
    version: z.literal("2.0"),
    extras: z.object({ sculta_unit: unit, sculta_version: version, sculta_yup: z.literal(true) }),
  }),
  scene: zero,
  scenes: z.tuple([z.object({ nodes: z.array(index).nonempty() })]),
  nodes: z.array(node).nonempty(),
  buffers: z.tuple([z.strictObject({ byteLength: z.int().positive() })]),
  bufferViews: z.array(view),
  accessors: z.array(accessor),
  meshes: z.array(z.strictObject({ name: z.string().optional(), primitives: z.tuple([primitive]) })),
  materials: z
    .array(z.object({ pbrMetallicRoughness: z.object({ baseColorFactor: tuple.optional() }).optional() }))
    .default([]),
  extensionsUsed: z.array(z.string().startsWith("KHR_materials_")).optional(),
});
export type Document = z.infer<typeof document>;
export function invalid(): never {
  throw new BlendError("REPLAY", "Invalid or unsupported Sculta GLB.");
}
export function get<T>(items: readonly T[], i: number): T {
  return items[i] ?? invalid();
}

export function decode(bytes: Uint8Array) {
  if (bytes.length > 32 * 1024 * 1024) throw new BlendError("LIMIT", "Reference GLB exceeds 32 MiB.");
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    data.length < 28 ||
    data.readUInt32LE(0) !== 0x46546c67 ||
    data.readUInt32LE(4) !== 2 ||
    data.readUInt32LE(8) !== data.length ||
    data.readUInt32LE(16) !== 0x4e4f534a
  )
    invalid();
  const end = 20 + data.readUInt32LE(12);
  if (end % 4 || end + 8 > data.length || data.readUInt32LE(end + 4) !== 0x004e4942) invalid();
  if (end > 4 * 1024 * 1024) throw new BlendError("LIMIT", "Reference metadata exceeds 4 MiB.");
  const bin = data.subarray(end + 8);
  if (bin.length % 4 || bin.length !== data.readUInt32LE(end)) invalid();
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(20, end)));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) invalid();
    throw error;
  }
  const parsed = document.safeParse(raw);
  if (!parsed.success) invalid();
  const doc = parsed.data;
  const length = doc.buffers[0].byteLength;
  if (length > bin.length || bin.length - length > 3) invalid();
  for (const v of doc.bufferViews) if (v.byteOffset + v.byteLength > length) invalid();
  const access = doc.accessors.map((a) => {
    const v = get(doc.bufferViews, a.bufferView);
    const offset = v.byteOffset + a.byteOffset;
    const width = a.componentType === 5121 ? 1 : a.componentType === 5123 ? 2 : 4;
    const size = width * ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as const)[a.type];
    const stride = v.byteStride ?? size;
    if (
      offset % width ||
      a.byteOffset % width ||
      stride < size ||
      a.byteOffset + (a.count - 1) * stride + size > v.byteLength
    )
      invalid();
    return { ...a, offset, stride, width };
  });
  return { doc, bin, access };
}
export type Glb = ReturnType<typeof decode>;
