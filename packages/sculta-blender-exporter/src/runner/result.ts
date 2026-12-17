import { createHash } from "node:crypto";
import { constants, lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { BlendError } from "../error.js";
import { version } from "../input.js";
import { digest, type PartId, type Plan, partId } from "../plan.js";

export const limit = 32 * 1024 * 1024;
export function hash(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

const receipt = z.strictObject({
  input: digest,
  output: digest,
  version,
  deviations: z.array(partId).max(256),
  distances: z.array(z.number().nonnegative().nullable()).max(256),
});

export interface Conversion {
  readonly bytes: Uint8Array;
  readonly version: string;
  readonly deviations: readonly PartId[];
  readonly distances: readonly (number | null)[];
}

async function read(path: string, max: number, expected: string) {
  const file = await lstat(path);
  if (!file.isFile() || file.nlink !== 1) throw new BlendError("VERIFY", "Expected a private regular file.");
  if (file.size > max) throw new BlendError("LIMIT", "Blender output exceeds size limit.");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (opened.dev !== file.dev || opened.ino !== file.ino || opened.nlink !== 1 || opened.size !== file.size)
      throw new BlendError("VERIFY", "Blender output changed.");
    const bytes = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) throw new BlendError("VERIFY", "Incomplete Blender output.");
      offset += bytesRead;
    }
    if (hash(bytes) !== expected) throw new BlendError("VERIFY", "Blender output digest mismatch.");
    return bytes;
  } finally {
    await handle.close();
  }
}

export async function verify(
  cwd: string,
  plan: Plan,
  hashes: { readonly input: string; readonly result: string },
): Promise<Conversion> {
  try {
    const json = await read(join(cwd, "result.json"), 16 * 1024, hashes.result);
    const report = receipt.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)));
    const { deviations, distances, version } = report;
    const ids = new Set(deviations);
    const mismatches = plan.parts.filter((_, i) => distances[i] === null);
    if (
      report.input !== hashes.input ||
      distances.length !== plan.parts.length ||
      ids.size !== deviations.length ||
      ids.size !== mismatches.length ||
      mismatches.some((part) => !ids.has(part.id) || !part.modifiers.length)
    ) {
      throw new BlendError("VERIFY", "Inconsistent Blender report.");
    }
    const bytes = await read(join(cwd, "output.blend"), limit, report.output);
    if (
      bytes.length <= 36 ||
      !/^BLENDER-v\d{3}$/.test(bytes.toString("latin1", 0, 12)) ||
      bytes.toString("latin1", bytes.length - 24, bytes.length - 20) !== "ENDB"
    )
      throw new BlendError("VERIFY", "Invalid Blender project.");
    return { bytes, version, deviations, distances };
  } catch (error) {
    if (error instanceof BlendError) throw error;
    throw new BlendError("VERIFY", "Missing or malformed Blender output.");
  }
}
