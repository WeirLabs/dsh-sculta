import { build } from "esbuild";

const host = {
  platform: "node",
  format: "esm",
  packages: "external",
  bundle: true,
  target: "node22",
  outdir: "dist",
};
await build({ ...host, entryPoints: ["src/engine/worker.ts"] });
