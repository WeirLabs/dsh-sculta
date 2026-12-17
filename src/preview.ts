import { z } from "zod";

// Keep incomplete diagnostics from older engines independent of the GLB.
const length = z.number().nonnegative();
const count = z.int().nonnegative().optional().catch(undefined);
export const statistics = z
  .array(
    z
      .object({
        name: z.string().min(1),
        size: z.tuple([length, length, length]).readonly().optional().catch(undefined),
        verts: count,
        faces: count,
        watertight: z.boolean().optional().catch(undefined),
      })
      .readonly(),
  )
  .readonly()
  .optional()
  .catch(undefined);
export type PartStats = NonNullable<z.infer<typeof statistics>>[number];
const glb: z.ZodType<Uint8Array> = z.instanceof(Uint8Array);
export const previewPayload = z.object({ glb, statistics }).readonly();
export type PreviewPayload = z.infer<typeof previewPayload>;
