import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import ky from "ky";
import semver from "semver";
import { Parser } from "tar";
import { z } from "zod";

export class VersionError extends Error {
  override readonly name = "VersionError";
}

const registry = "https://registry.npmjs.org/sculta-3d";
const MiB = 1024 * 1024;
export const compatible = z
  .string()
  .regex(/^0\.4\.[1-9]\d*$/)
  .refine((v) => semver.satisfies(v, ">=0.4.6 <0.5.0"));
const empty = z.strictObject({}).optional();
const manifest = z.object({
  name: z.literal("sculta-3d"),
  version: compatible,
  dependencies: empty,
  optionalDependencies: empty,
  peerDependencies: empty,
  bundleDependencies: z.array(z.never()).optional(),
  bundledDependencies: z.array(z.never()).optional(),
});
const metadata = manifest.extend({
  dist: z.object({ tarball: z.string(), integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/) }),
});
const catalog = z.object({ name: z.literal("sculta-3d"), versions: z.record(z.string(), z.unknown()) });
export type Release = Readonly<z.infer<typeof metadata>>;

async function download(url: string, limit: number, signal: AbortSignal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  try {
    const response = await ky.get(url, {
      signal: timeout,
      redirect: "error",
      retry: 0,
      timeout: 15000,
      credentials: "omit",
      throwHttpErrors: false,
    });
    if (!response.ok || !response.body || response.redirected) {
      await response.body?.cancel();
      throw new VersionError("Official registry unavailable. Check your connection and retry.");
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(chunks, size);
      size += chunk.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new VersionError("Sculta download exceeds the size limit.");
      }
      chunks.push(chunk.value);
    }
  } catch (error) {
    if (error instanceof VersionError) throw error;
    throw new VersionError("Cannot reach the official npm registry. Check your connection and retry.");
  }
}

export async function releases(signal: AbortSignal) {
  const data = await download(registry, 2 * MiB, signal);
  const parsed = z
    .string()
    .transform((text, ctx): unknown => {
      try {
        return JSON.parse(text);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        ctx.addIssue({ code: "custom", message: "Malformed JSON" });
        return z.NEVER;
      }
    })
    .pipe(catalog)
    .safeParse(data.toString());
  if (!parsed.success) throw new VersionError("Invalid official Sculta registry response. Retry later.");
  const { versions } = parsed.data;
  const result: Release[] = [];
  for (const [version, value] of Object.entries(versions)) {
    if (!compatible.safeParse(version).success) continue;
    const release = metadata.safeParse(value);
    if (
      !release.success ||
      release.data.version !== version ||
      release.data.dist.tarball !== `${registry}/-/sculta-3d-${version}.tgz`
    ) {
      throw new VersionError("Invalid official Sculta release metadata or source. Retry later.");
    }
    result.push(release.data);
  }
  return result.sort((a, b) => semver.rcompare(a.version, b.version));
}

export const runtimeFiles = [
  "package.json",
  "lib/index.mjs",
  "lib/edge.mjs",
  "wasm/sculta.wasm",
  "LICENSE",
] as const;
export function digest(bytes: Uint8Array) {
  return createHash("sha512").update(bytes).digest("base64");
}

export async function unpack(release: Release, signal: AbortSignal) {
  const bytes = await download(release.dist.tarball, 4 * MiB, signal);
  if (`sha512-${digest(bytes)}` !== release.dist.integrity)
    throw new VersionError("Sculta SHA-512 integrity mismatch. Retry later.");
  try {
    // Bound decompression before parsing tar; never pass archive paths to the filesystem.
    const raw = await promisify(gunzip)(bytes, { maxOutputLength: 12 * MiB });
    const unsafe = new VersionError("Unsafe or oversized Sculta archive. Choose another version.");
    if (!raw.subarray(0, 8).equals(Buffer.from("package/"))) throw unsafe;
    const files = new Map<string, Buffer>();
    const parser = new Parser({
      strict: true,
      onReadEntry(entry) {
        if (
          entry.type !== "File" ||
          !/^package\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/.test(entry.path) ||
          files.has(entry.path) ||
          files.size >= 256 ||
          entry.size > 8 * MiB
        )
          throw unsafe;
        const chunks: Buffer[] = [];
        entry.on("data", (chunk: Buffer) => chunks.push(chunk));
        entry.on("end", () => files.set(entry.path, Buffer.concat(chunks)));
        entry.resume();
      },
    });
    parser.on("ignoredEntry", () => {
      throw unsafe;
    });
    parser.on("meta", () => {
      throw unsafe;
    });
    parser.end(raw);
    const pkg = manifest.extend({
      version: z.literal(release.version),
      type: z.literal("module"),
      main: z.literal("./lib/index.mjs"),
    });
    pkg.parse(JSON.parse(files.get("package/package.json")?.toString() ?? "null"));
    return runtimeFiles.map((path) => {
      const content = files.get(`package/${path}`);
      if (!content?.length) throw unsafe;
      return { path, content };
    });
  } catch (error) {
    if (error instanceof VersionError) throw error;
    throw new VersionError("Invalid or oversized Sculta package. Choose another version.");
  }
}
