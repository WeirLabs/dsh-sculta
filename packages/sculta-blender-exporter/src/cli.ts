#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { link, lstat, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { analyze, BakeRequired, BlendError, exportBlend, parseRequest } from "./index.js";

const usage =
  "sculta-blender-exporter analyze|export [input.sculta|-] [--history] [--part NAME] [--blender ABSOLUTE_PATH --out NEW.blend [--allow-bake ID]...]";
function args() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        blender: { type: "string" },
        out: { type: "string" },
        part: { type: "string" },
        history: { type: "boolean" },
        "allow-bake": { type: "string", multiple: true },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new BlendError("INPUT", usage);
  }
}
async function source(file: string, history: boolean, signal: AbortSignal): Promise<unknown> {
  try {
    if (file !== "-" && !(await lstat(file)).isFile())
      throw new BlendError("INPUT", "Expected a regular input file.");
    const stream = file === "-" ? process.stdin : createReadStream(file, { signal });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > 4 * 1024 * 1024) throw new BlendError("LIMIT", "Input exceeds 4 MiB.");
      chunks.push(chunk);
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    return history ? JSON.parse(text) : text;
  } catch (error) {
    if (error instanceof BlendError) throw error;
    throw new BlendError("INPUT", "Cannot read input or parse history.");
  }
}
async function publish(file: string, bytes: Uint8Array, signal: AbortSignal) {
  try {
    const parent = await realpath(dirname(file));
    const dir = await mkdtemp(join(parent, ".sculta-"));
    try {
      const staged = join(dir, "project.blend");
      await writeFile(staged, bytes, { flag: "wx", mode: 0o600, signal });
      signal.throwIfAborted();
      await link(staged, join(parent, basename(file)));
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 2 });
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new BlendError("WRITE", "Could not create a new file. Check the destination before retrying.");
  }
}
async function main(signal: AbortSignal) {
  const { values, positionals } = args();
  if (values.help) {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const [cmd, file = "-"] = positionals;
  const { out, blender, part, "allow-bake": allowBake } = values;
  if (positionals.length > 2 || (cmd !== "analyze" && cmd !== "export")) throw new BlendError("INPUT", usage);
  const input = parseRequest({
    source: await source(file, values.history ?? extname(file) === ".json", signal),
    part,
  });
  switch (cmd) {
    case "analyze": {
      if (out !== undefined || blender !== undefined || allowBake !== undefined)
        throw new BlendError("INPUT", usage);
      return await analyze(input, signal);
    }
    case "export": {
      if (!out || extname(out).toLowerCase() !== ".blend" || !blender) throw new BlendError("INPUT", usage);
      const result = await exportBlend(input, { blender, signal, ...(allowBake && { allowBake }) });
      await publish(out, result.bytes, signal);
      return { ...result.report, bytes: result.bytes.length, distances: result.distances };
    }
    default:
      return cmd satisfies never;
  }
}
const controller = new AbortController();
const cancel = () => {
  controller.abort();
  process.stdin.destroy();
};
process.once("SIGINT", cancel);
process.once("SIGTERM", cancel);
try {
  const report = await main(controller.signal);
  if (report) process.stdout.write(`${JSON.stringify(report)}\n`);
} catch (error) {
  const failure =
    error instanceof BlendError
      ? error
      : new BlendError("PROCESS", controller.signal.aborted ? "Cancelled." : "Export failed.");
  process.stderr.write(
    `${JSON.stringify({ code: failure.code, message: failure.message, ...(error instanceof BakeRequired && { analysis: error.analysis }) })}\n`,
  );
  process.exitCode = 1;
}
