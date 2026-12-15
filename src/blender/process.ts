import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EngineError } from "../engine/protocol.js";

export const blenderInject = ["subprocess"] as const;
export interface BlenderContext {
  readonly subprocess?:
    | {
        resolveExecutable(
          path: string,
          env?: Readonly<Record<string, string>>,
          signal?: AbortSignal,
        ): Promise<string>;
        spawn(spec: {
          readonly argv: readonly string[];
          readonly cwd: string;
          readonly signal: AbortSignal;
          readonly env: NodeJS.ProcessEnv;
          readonly graceMs: number;
          readonly stdio: {
            readonly stdin: "ignore";
            readonly stdout: { readonly maxBytes: number };
            readonly stderr: { readonly maxBytes: number };
          };
        }): {
          readonly done: Promise<{ readonly exitCode: number | null }>;
          readonly collected: { readonly stdout?: { readFrom(offset: number): { readonly text: string } } };
          terminate(): void;
          waitForExit(signal?: AbortSignal): Promise<boolean>;
        };
      }
    | undefined;
}

const script = fileURLToPath(new URL("./convert.py", import.meta.url));
const limit = 32 * 1024 * 1024;

function environment(cwd: string) {
  // DSH overlays env on the host environment rather than replacing it.
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.keys(process.env).map((key) => [key, undefined]));
  const { SystemRoot } = process.env;
  return {
    ...env,
    ...(process.platform === "win32" ? { SystemRoot } : {}),
    HOME: cwd,
    USERPROFILE: cwd,
    APPDATA: cwd,
    LOCALAPPDATA: cwd,
    TMPDIR: cwd,
    TMP: cwd,
    TEMP: cwd,
    BLENDER_USER_RESOURCES: cwd,
    LANG: "en_US.UTF-8",
  };
}

export class Converter {
  constructor(
    readonly root: string,
    readonly service: NonNullable<BlenderContext["subprocess"]>,
  ) {}

  async run(path: string, glb: Uint8Array | undefined, signal: AbortSignal) {
    signal.throwIfAborted();
    if (glb && glb.length > limit) throw new EngineError("resource", "GLB exceeds 32 MiB.");
    const cwd = await mkdtemp(join(this.root, "fbx-"));
    try {
      if (glb) await writeFile(join(cwd, "input.glb"), glb, { flag: "wx", signal });
      const child = this.service.spawn({
        argv: [
          path,
          "--background",
          "--factory-startup",
          "--disable-autoexec",
          "--offline-mode",
          "--python-exit-code",
          "1",
          "--python",
          script,
          "--",
          glb ? "convert" : "probe",
        ],
        cwd,
        signal,
        env: environment(cwd),
        graceMs: 1000,
        stdio: { stdin: "ignore", stdout: { maxBytes: 8192 }, stderr: { maxBytes: 1024 } },
      });
      let exited: boolean;
      try {
        const { exitCode } = await child.done;
        if (exitCode !== 0)
          throw new EngineError(
            "runtime",
            "Blender conversion failed. Check GLB import and FBX support in Blender settings.",
          );
      } finally {
        child.terminate();
        exited = await child.waitForExit(AbortSignal.timeout(5000));
      }
      if (!exited) throw new EngineError("runtime", "Blender did not exit cleanly.");
      signal.throwIfAborted();
      const report = child.collected.stdout?.readFrom(0).text ?? "";
      const match = /^SCULTA_FBX (\d+\.\d+\.\d+) ([a-f0-9]{64})\r?$/m.exec(report);
      const version = match?.[1];
      if (!version)
        throw new EngineError("runtime", "Blender verification failed. Check the executable in settings.");
      const target = join(cwd, "output.fbx");
      const stat = await lstat(target);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit)
        throw new EngineError("resource", "Expected a private FBX file up to 32 MiB.");
      const bytes = await readFile(target, { signal });
      if (
        bytes.toString("latin1", 0, 23) !== "Kaydara FBX Binary  \x00\x1a\x00" ||
        createHash("sha256").update(bytes).digest("hex") !== match?.[2]
      )
        throw new EngineError("runtime", "Invalid Blender FBX output.");
      return { version, bytes };
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 2 });
    }
  }
}
