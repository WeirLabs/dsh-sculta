import { spawn } from "node:child_process";
import { access, constants, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute } from "node:path";
import type { Readable } from "node:stream";
import { BlendError } from "../error.js";
import type { Execution } from "./process.js";

const service: Execution["service"] = {
  spawn({ argv, cwd, env, stdio, graceMs, signal }) {
    const [file, ...args] = argv;
    if (!file) throw new BlendError("PROCESS", "Missing Blender executable.");
    signal.throwIfAborted();
    const child = spawn(file, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let escalation: NodeJS.Timeout | undefined;
    let failed = false;
    const terminate = () => {
      if (child.exitCode !== null || child.signalCode !== null || escalation) return;
      child.kill();
      escalation = setTimeout(() => child.kill("SIGKILL"), graceMs);
    };
    const fail = () => {
      failed = true;
      terminate();
    };
    const collect = (stream: Readable, limit: number) => {
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on("error", fail);
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size >= limit) terminate();
        else chunks.push(chunk);
      });
      return {
        readFrom: (offset: number) => ({
          text: Buffer.concat(chunks).toString("utf8", offset),
          truncated: size >= limit,
        }),
      };
    };
    const collected = {
      stdout: collect(child.stdout, stdio.stdout.maxBytes),
      stderr: collect(child.stderr, stdio.stderr.maxBytes),
    };
    child.on("error", () => {
      failed = true;
    });
    // close, unlike exit, also waits for the final stdout/stderr bytes.
    const done = new Promise<{ readonly exitCode: number | null }>((resolve) => {
      child.once("close", (exitCode) => {
        clearTimeout(escalation);
        signal.removeEventListener("abort", terminate);
        resolve({ exitCode: failed ? null : exitCode });
      });
    });
    signal.addEventListener("abort", terminate, { once: true });
    return {
      done,
      collected,
      terminate,
      async waitForExit() {
        await done;
        return true;
      },
    };
  },
};

function blender(path: string) {
  return isAbsolute(path) && !/^[\\/]{2}/.test(path) && /^blender(?:\.exe)?$/i.test(basename(path));
}

export async function local(executable: string, signal: AbortSignal): Promise<Execution> {
  try {
    signal.throwIfAborted();
    if (!blender(executable)) throw new BlendError("PROCESS", "Select an absolute local Blender executable.");
    const path = await realpath(executable);
    if (!blender(path) || !(await stat(path)).isFile())
      throw new BlendError("PROCESS", "Invalid Blender executable.");
    await access(path, constants.X_OK);
    const root = await realpath(tmpdir());
    signal.throwIfAborted();
    return { executable: path, root, service };
  } catch (error) {
    if (signal.aborted) throw new BlendError("PROCESS", "Conversion cancelled.");
    if (error instanceof BlendError) throw error;
    throw new BlendError("PROCESS", "Cannot access local Blender.");
  }
}
