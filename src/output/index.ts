import { posix } from "node:path";
import { z } from "zod";
import { exportFormats, maxExportBytes } from "../formats.js";

type Session = { readonly id: string };
type Target = { readonly targetKey: string; readonly displayPath: string };
type Policy = {
  readonly mode: "read-only" | "workspace-write" | "danger-full-access";
  readonly workspaceRoot: string;
  readonly sessionId?: string;
  readonly additionalWritableRoots?: readonly string[];
};

export interface OutputExecution {
  readonly agent?: { readonly session: Session };
  readonly host?: { readonly id: string };
  readonly signal: AbortSignal;
}
type Source = Pick<OutputExecution, "host" | "signal"> & { readonly session: Session };
type ExportFile = {
  readonly path: string;
  readonly format: string;
  readonly bytes: Uint8Array;
  readonly expectedTarget?: string;
};

export interface OutputContext {
  readonly sandboxPolicy: { resolve(request: { readonly session: Session }): Policy };
  readonly fs: {
    resolve(path: string, options: { readonly cwd: string; readonly signal: AbortSignal }): Promise<Target>;
    contains(root: Target, target: Target): boolean;
    lstat(
      path: string,
      options: { readonly cwd: string },
      signal: AbortSignal,
    ): Promise<{ readonly type: "directory" | "file" | "symlink" | "other" } | undefined>;
    writeBytes(
      target: Target,
      data: Uint8Array,
      intent: { readonly kind: "createIfAbsent" },
      signal: AbortSignal,
      policy: Policy,
    ): Promise<{ readonly operation: "create" | "update" }>;
  };
}

const destination = z
  .object({
    format: z.enum(exportFormats),
    path: z
      .string()
      .min(1)
      .max(1024)
      .refine((path) => {
        const components = path.split("/");
        return (
          components.length <= 64 &&
          components.every(
            (part) =>
              part.length > 0 &&
              part.length <= 255 &&
              !/[. ]$|[\\:<>"|?*]|\p{Cc}/u.test(part) &&
              !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part),
          )
        );
      }),
  })
  .refine(({ path, format }) => posix.extname(path).toLowerCase() === `.${format}`);

class ExportError extends Error {
  override readonly name = "ExportError";
  constructor(
    readonly code: "EXPORT_PATH" | "EXPORT_DENIED" | "EXPORT_EXISTS" | "EXPORT_IO" | "EXPORT_SIZE",
    message: string,
  ) {
    super(message);
  }
}

export async function writeExport(
  ctx: OutputContext,
  exec: OutputExecution,
  file: ExportFile,
): Promise<string> {
  exec.signal.throwIfAborted();
  if (!exec.agent?.session) throw new ExportError("EXPORT_DENIED", "Export requires a local DSH session.");
  const { signal, host } = exec;
  return publishExport(
    ctx,
    { signal, session: exec.agent.session, ...(host !== undefined && { host }) },
    file,
  );
}

export async function publishExport(ctx: OutputContext, source: Source, file: ExportFile): Promise<string> {
  if (!file.bytes.byteLength || file.bytes.byteLength > maxExportBytes) {
    throw new ExportError("EXPORT_SIZE", "Export must be nonempty and at most 32 MiB.");
  }
  return destinationCheck(ctx, source, file);
}

// A read-only preflight and final publication both resolve the current policy and path.
export function preflight(ctx: OutputContext, source: Source, file: Pick<ExportFile, "path" | "format">) {
  return destinationCheck(ctx, source, { path: file.path, format: file.format });
}
async function destinationCheck(
  ctx: OutputContext,
  source: Source,
  file: Omit<ExportFile, "bytes"> & { readonly bytes?: Uint8Array },
): Promise<string> {
  const { session, signal } = source;
  signal.throwIfAborted();
  if (!session.id || source.host !== undefined) {
    throw new ExportError("EXPORT_DENIED", "Export requires a local DSH session.");
  }
  const { bytes } = file;
  const parsed = destination.safeParse(file);
  if (!parsed.success) {
    throw new ExportError(
      "EXPORT_PATH",
      "Use a workspace-relative path with / separators and the selected format extension.",
    );
  }
  const { path } = parsed.data;
  const { fs } = ctx;
  try {
    const policy = ctx.sandboxPolicy.resolve({ session });
    const cwd = policy.workspaceRoot;
    if (
      !cwd ||
      !["workspace-write", "danger-full-access"].includes(policy.mode) ||
      (policy.sessionId !== undefined && policy.sessionId !== session.id)
    ) {
      throw new ExportError("EXPORT_DENIED", "Session policy does not authorize workspace writes.");
    }
    const root = await fs.resolve(".", { cwd, signal });
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const info = await fs.lstat(prefix, { cwd }, signal);
      if (!info) break;
      if (info.type === "symlink")
        throw new ExportError("EXPORT_PATH", "Export paths cannot contain symbolic links.");
      if (prefix === path)
        throw new ExportError("EXPORT_EXISTS", "Choose a new file; the export target already exists.");
      if (info.type !== "directory")
        throw new ExportError("EXPORT_PATH", "Export parent is not a directory.");
    }
    // Canonical containment is stricter than DSH's temporary and additional writable roots.
    const target = await fs.resolve(path, { cwd, signal });
    if (!fs.contains(root, target) || target.targetKey === root.targetKey) {
      throw new ExportError("EXPORT_PATH", "Export must remain inside the session workspace.");
    }
    signal.throwIfAborted();
    if (!bytes) return target.targetKey;
    if (file.expectedTarget !== undefined && file.expectedTarget !== target.targetKey)
      throw new ExportError("EXPORT_DENIED", "The approved destination changed. Review again.");
    await fs.writeBytes(target, bytes, { kind: "createIfAbsent" }, signal, policy);
    return path;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ExportError) throw error;
    if (error instanceof Error && "code" in error) {
      if (error.code === "FS_SANDBOX_DENIED")
        throw new ExportError("EXPORT_DENIED", "DSH denied this export.");
      if (error.code === "FS_NOT_OBSERVED")
        throw new ExportError("EXPORT_EXISTS", "Another file was created here; choose a new file.");
    }
    throw new ExportError(
      "EXPORT_IO",
      "DSH could not create the export. Check the destination and filesystem provider.",
    );
  }
}
