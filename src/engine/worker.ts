import { parentPort, workerData } from "node:worker_threads";
import type { ScultaEngine } from "sculta-3d";
import { type Plan, planWithEngine } from "../../packages/sculta-blender-exporter/src/core.js";
import { check } from "./check.js";
import { model } from "./model.js";
import { EngineError, jobSchema, type Result } from "./protocol.js";

async function execute(): Promise<Result | Plan> {
  const { entry, request, discover, blend } = jobSchema.parse(workerData);
  const unavailable = "Sculta unavailable. Reinstall the compatible sculta-3d package or plugin.";
  let engine: ScultaEngine;
  try {
    const module: typeof import("sculta-3d") = await import(entry);
    engine = await module.loadSculta();
  } catch (error) {
    throw new EngineError("runtime", `${unavailable} ${error instanceof Error ? error.name : "Load failed"}`);
  }
  try {
    if (blend)
      return planWithEngine(engine, blend.version, {
        source: { schemaVersion: 1, engineVersion: blend.version, steps: blend.history },
        part: blend.part,
      });
    const session = engine.createSession();
    try {
      if (request) return model(engine, session, request);
      if (!engine.spec()) throw new EngineError("runtime", "Language unavailable");
      return check(session, discover);
    } finally {
      session.free();
    }
  } catch (error) {
    if (!request && !blend) throw new EngineError("runtime", `${unavailable} Capability check failed.`);
    if (error instanceof EngineError) throw error;
    const message = error instanceof Error ? error.message.slice(0, 2048) : "Modeling failed";
    const syntax = /expected |unknown (?:function|keyword|pipeline)|unexpected |parse error/i.test(message);
    throw new EngineError(syntax ? "syntax" : "geometry", message);
  }
}
if (!parentPort) throw new EngineError("runtime", "Missing worker port");
const result = await execute();
const buffer = "bytes" in result ? result.bytes?.buffer : undefined;
parentPort.postMessage(result, buffer instanceof ArrayBuffer ? [buffer] : []);
