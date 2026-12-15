import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { z } from "zod";
import { assertNever, EngineError } from "../engine/protocol.js";
import { type BlenderContext, Converter } from "./process.js";

export { type BlenderContext, blenderInject } from "./process.js";

const config = z.strictObject({
  path: z.string().refine(isAbsolute),
  resolved: z.string().refine(isAbsolute),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
});
type Settings = { readonly action: "status" | "configure" | "clear"; readonly path?: string | undefined };
type Status = { readonly ready: boolean; readonly version: string | null; readonly error: string | null };
const disabled = { ready: false, version: null, error: null } as const;

function failure(error: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if (error instanceof EngineError) return error;
  return new EngineError(
    "runtime",
    "Blender unavailable. Check permissions and configure a trusted Blender executable in settings.",
  );
}

export class Blender {
  private readonly file: string;
  private readonly root: string;
  private readonly ctx: BlenderContext;
  private active = false;
  constructor(root: string, ctx: BlenderContext) {
    this.root = root;
    this.ctx = ctx;
    this.file = join(root, "blender.json");
  }

  private async exclusive<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>) {
    signal.throwIfAborted();
    if (this.active)
      throw new EngineError("resource", "Blender is busy. Retry when the current job finishes.");
    this.active = true;
    const timeout = AbortSignal.timeout(60000);
    try {
      return await run(AbortSignal.any([signal, timeout]));
    } catch (error) {
      if (timeout.aborted) throw new EngineError("resource", "Blender timed out after 60 seconds.");
      throw failure(error, signal);
    } finally {
      this.active = false;
    }
  }

  private async identify(path: string, signal: AbortSignal) {
    if (!isAbsolute(path) || !/^blender(?:\.exe)?$/i.test(basename(path)))
      throw new EngineError(
        "runtime",
        "Select the absolute path to the Blender executable, not an application folder or command.",
      );
    const service = this.ctx.subprocess;
    if (!service) throw new EngineError("runtime", "Local managed processes are unavailable.");
    const resolved = await realpath(path);
    if (!/^blender(?:\.exe)?$/i.test(basename(resolved)))
      throw new EngineError("runtime", "Select a trusted Blender executable directly.");
    if (resolved !== (await service.resolveExecutable(resolved, undefined, signal)))
      throw new EngineError("runtime", "Could not resolve local Blender.");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(resolved, { signal })) hash.update(chunk);
    return { path, resolved, digest: hash.digest("hex"), converter: new Converter(this.root, service) };
  }

  private async load(signal: AbortSignal) {
    const info = await lstat(this.file).catch((error) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!info) return undefined;
    if (!info.isFile() || info.nlink !== 1 || info.size > 16384)
      throw new EngineError("runtime", "Clear invalid Blender settings.");
    const saved = config.parse(JSON.parse(await readFile(this.file, { encoding: "utf8", signal })));
    const check = await this.identify(saved.path, signal);
    if (check.resolved !== saved.resolved || check.digest !== saved.digest)
      throw new EngineError("runtime", "Blender changed. Configure it again in settings.");
    return { ...check, version: saved.version };
  }

  async settings(input: Settings, signal: AbortSignal): Promise<Status> {
    try {
      return await this.exclusive(signal, async (deadline) => {
        switch (input.action) {
          case "status": {
            const saved = await this.load(deadline);
            return saved ? { ready: true, version: saved.version, error: null } : disabled;
          }
          case "clear":
            await rm(this.file, { force: true });
            return disabled;
          case "configure": {
            const { path, resolved, digest, converter } = await this.identify(input.path ?? "", deadline);
            await mkdir(this.root, { recursive: true, mode: 0o700 });
            if (!(await lstat(this.root)).isDirectory())
              throw new EngineError("runtime", "Unsafe Blender storage.");
            const { version } = await converter.run(resolved, undefined, deadline);
            const temp = join(this.root, `blender-${randomUUID()}.tmp`);
            try {
              await writeFile(temp, JSON.stringify({ path, resolved, digest, version }), {
                flag: "wx",
                mode: 0o600,
                signal: deadline,
              });
              deadline.throwIfAborted();
              await rename(temp, this.file);
            } finally {
              await rm(temp, { force: true });
            }
            return { ready: true, version, error: null };
          }
          default:
            return assertNever(input.action);
        }
      });
    } catch (error) {
      return { ...disabled, error: failure(error, signal).message };
    }
  }

  async convert(glb: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
    return this.exclusive(signal, async (deadline) => {
      const saved = await this.load(deadline);
      if (!saved) throw new EngineError("runtime", "Configure Blender in settings before exporting FBX.");
      const result = await saved.converter.run(saved.resolved, glb, deadline);
      deadline.throwIfAborted();
      if (result.version !== saved.version)
        throw new EngineError("runtime", "Blender version changed. Configure it again.");
      return result.bytes;
    });
  }
}
