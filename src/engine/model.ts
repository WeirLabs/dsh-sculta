import type { ScultaEngine, ScultaSession } from "sculta-3d";
import { maxExportBytes } from "../formats.js";
import { assertNever, type Change, type Command, EngineError, type Job, type Result } from "./protocol.js";

// Worker resourceLimits cover V8 heaps but not WASM pages. Check external allocations
// between synchronous calls; the host deadline also covers an in-flight operation.
function checkMemory(): void {
  if (process.memoryUsage().external > 256 * 1024 * 1024)
    throw new EngineError("resource", "Sculta exceeded 256 MiB of external memory; simplify geometry");
}
function apply(session: ScultaSession, change: Change): string {
  switch (change.kind) {
    case "tx":
      return session.tx(change.action, change.tag);
    case "eval": {
      const observation = session.eval(change.code, {
        strict: true,
        dialect: "pipe",
        ...(change.unit && { unit: change.unit }),
      });
      if (!observation.ok || observation.boolean_approximate)
        throw new EngineError("geometry", observation.text.slice(0, 2048));
      return observation.text;
    }
    default:
      return assertNever(change);
  }
}

function inspect(
  engine: ScultaEngine,
  session: ScultaSession,
  cmd: Extract<Command, { kind: "inspect" }>,
): string {
  switch (cmd.action) {
    case "spec":
      return engine.spec({ dialect: "pipe" });
    case "lint":
      return session.lint().text;
    case "scene":
      return session.inspect().text;
    case "part": {
      if (!cmd.part) throw new EngineError("geometry", "Part name required");
      const text = session.inspectPart(cmd.part);
      return text.includes("unit=") ? text : `${text}\nunit=m`;
    }
    default:
      return assertNever(cmd.action);
  }
}

export function model(
  engine: ScultaEngine,
  session: ScultaSession,
  { history, command }: NonNullable<Job["request"]>,
): Result {
  for (const change of history) {
    apply(session, change);
    checkMemory();
  }
  let text: string;
  switch (command.kind) {
    case "eval":
    case "tx":
      text = apply(session, command);
      break;
    case "inspect":
      text = inspect(engine, session, command);
      break;
    case "preview":
    case "export": {
      const { part, format } =
        command.kind === "preview" ? { part: undefined, format: "glb" as const } : command;
      const observations = session.inspect().parts;
      const parts = Object.keys(observations);
      if (!parts.length) throw new EngineError("geometry", "Cannot export an empty scene");
      if (part !== undefined && !parts.includes(part))
        throw new EngineError("geometry", `Unknown part: ${part}`);
      const bytes = part ? session.exportBytes(format, { part }) : session.exportSceneBytes(format);
      checkMemory();
      if (!bytes.length) throw new EngineError("geometry", "Empty export");
      if (bytes.length > maxExportBytes)
        throw new EngineError("resource", "Export exceeds 32 MiB; simplify geometry or export a part");
      const result = { summary: `${format}: ${bytes.length} bytes`, empty: false, parts, bytes };
      if (command.kind === "export") return result;
      const statistics = Object.entries(observations).map(([name, { size, verts, faces, watertight }]) => ({
        name,
        size,
        verts,
        faces,
        watertight,
      }));
      return { ...result, statistics };
    }
    default:
      return assertNever(command);
  }
  const parts = Object.keys(session.inspect().parts);
  checkMemory();
  return {
    summary: text.length > 8192 ? `${text.slice(0, 8176)}… [truncated]` : text,
    empty: parts.length === 0,
    parts,
  };
}
