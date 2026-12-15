import type { ScultaSession } from "sculta-3d";
import { EngineError, formats, type ProbeResult } from "./protocol.js";

type NativeFormat = (typeof formats)[number];
const baseline = new Set<NativeFormat>(["glb", "stl", "step", "png"]);

function supported(discover: boolean, generate: (format: NativeFormat) => Uint8Array) {
  return formats.filter((format) => {
    if (baseline.has(format)) {
      if (!generate(format).length) throw new EngineError("runtime", `Unsupported ${format} export`);
      return true;
    }
    if (!discover) return false;
    try {
      return generate(format).length > 0;
    } catch (error) {
      // Earlier WASM bindings can reject unfamiliar extensions in just one scope.
      if (error instanceof Error || typeof error === "string") return false;
      throw error;
    }
  });
}

export function check(session: ScultaSession, discover = false): ProbeResult {
  session.eval("base = box(4,2,1)", { strict: true, unit: "mm" });
  session.tx("checkpoint", "start");
  session.eval("pin = box(1,1,1,z0=5)", { strict: true });
  const { base } = session.inspect().parts;
  if (
    session.syncStatus().parts !== 2 ||
    !base?.watertight ||
    base.volume !== 8 ||
    !session.inspectPart("base") ||
    !session.lint().text
  )
    throw new EngineError("runtime", "Scene check failed");
  const capabilities = {
    scene: supported(discover, (format) => session.exportSceneBytes(format)),
    part: supported(discover, (format) => session.exportBytes(format, { part: "base" })),
  };
  session.tx("undo");
  session.tx("rollback", "start");
  session.tx("reset");
  return { summary: "OK", empty: true, parts: [], capabilities };
}
