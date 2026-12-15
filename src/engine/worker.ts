import { parentPort, workerData } from "node:worker_threads";
import type { ScultaEngine, ScultaSession } from "sculta-3d";
import { check } from "./check.js";
import { model } from "./model.js";
import { EngineError, jobSchema, type Result } from "./protocol.js";

async function execute(): Promise<Result> {
  const { entry, request, discover } = jobSchema.parse(workerData);
  const unavailable = "Sculta unavailable. Reinstall the compatible sculta-3d package or plugin.";
  let engine: ScultaEngine;
  let session: ScultaSession;
  try {
    const module: typeof import("sculta-3d") = await import(entry);
    engine = await module.loadSculta();
    session = engine.createSession();
  } catch (error) {
    throw new EngineError("runtime", `${unavailable} ${error instanceof Error ? error.name : "Load failed"}`);
  }
  try {
    if (request) return model(engine, session, request);
    if (!engine.spec()) throw new EngineError("runtime", "Language unavailable");
    return check(session, discover);
  } catch (error) {
    if (!request) throw new EngineError("runtime", `${unavailable} Capability check failed.`);
    if (error instanceof EngineError) throw error;
    const message = error instanceof Error ? error.message.slice(0, 2048) : "Modeling failed";
    const syntax = /expected |unknown (?:function|keyword|pipeline)|unexpected |parse error/i.test(message);
    throw new EngineError(syntax ? "syntax" : "geometry", message);
  } finally {
    session.free();
  }
}
if (!parentPort) throw new EngineError("runtime", "Missing worker port");
const result = await execute();
const buffer = result.bytes?.buffer;
parentPort.postMessage(result, buffer instanceof ArrayBuffer ? [buffer] : []);
