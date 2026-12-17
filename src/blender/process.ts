import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convert, type Execution } from "../../packages/sculta-blender-exporter/src/managed.js";
import type { Plan } from "../../packages/sculta-blender-exporter/src/plan.js";
import { blendPlan } from "../engine/index.js";
import { EngineError } from "../engine/protocol.js";
import { baseline } from "../versions/storage.js";

export const blenderInject = ["subprocess"] as const;
export interface BlenderContext {
  readonly subprocess?:
    | (Execution["service"] & {
        resolveExecutable(
          path: string,
          env?: Readonly<Record<string, string>>,
          signal?: AbortSignal,
        ): Promise<string>;
      })
    | undefined;
}

const script = fileURLToPath(new URL("./convert.py", import.meta.url));
const projectScript = fileURLToPath(
  new URL(
    import.meta.url.endsWith(".ts")
      ? "../../packages/sculta-blender-exporter/blender/main.py"
      : "./blender/main.py",
    import.meta.url,
  ),
);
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

async function detect(probe: Promise<string>, signal: AbortSignal) {
  try {
    return await probe;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error) return undefined;
    throw error;
  }
}
export class Converter {
  constructor(
    readonly root: string,
    readonly service: NonNullable<BlenderContext["subprocess"]>,
  ) {}

  project(executable: string, plan: Plan, signal: AbortSignal) {
    return convert(
      plan,
      { root: this.root, service: this.service, executable, script: projectScript },
      signal,
    );
  }

  async probe(executable: string, signal: AbortSignal) {
    const mesh = await detect(
      this.run(executable, undefined, signal).then((result) => result.version),
      signal,
    );
    signal.throwIfAborted();
    const project = await detect(this.probeProject(executable, signal), signal);
    const version = mesh ?? project;
    if (!version)
      throw new EngineError(
        "runtime",
        "Blender failed both FBX and BLEND checks. Check permissions and configure Blender again.",
      );
    if (mesh && project && mesh !== project)
      throw new EngineError("runtime", "Blender version changed during detection. Configure it again.");
    return { version, fbx: Boolean(mesh), blend: Boolean(project) };
  }

  private async probeProject(executable: string, signal: AbortSignal) {
    const plan = await blendPlan(
      import.meta.resolve("sculta-3d"),
      {
        version: baseline,
        history: [{ kind: "eval", code: "plate = box(4,2,0.4) | cut(cyl(0.5,1))" }],
      },
      signal,
    );
    if (plan.parts[0]?.modifiers[0]?.op !== "cut")
      throw new EngineError("runtime", "Missing Blender Boolean probe.");
    const result = await this.project(executable, plan, signal);
    if (result.deviations.length) throw new EngineError("runtime", "Blender Boolean verification failed.");
    return result.version;
  }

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
