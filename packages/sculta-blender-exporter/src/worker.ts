import { parentPort, workerData } from "node:worker_threads";
import { loadSculta } from "sculta-3d";
import { planWithEngine } from "./core.js";
import { BlendError } from "./error.js";

if (!parentPort) throw new BlendError("REPLAY", "Expected a worker channel.");
try {
  const engine = await loadSculta();
  const plan = planWithEngine(engine, "0.4.7", workerData);
  parentPort.postMessage({ kind: "plan", plan });
} catch (error) {
  if (!(error instanceof BlendError)) throw error;
  parentPort.postMessage({
    kind: "failure",
    code: error.code,
    detail: error.message.slice(error.code.length + 2),
  });
}
