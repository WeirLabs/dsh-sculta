import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import manifest from "./package.json" with { type: "json" };

const host = {
  platform: "node",
  format: "esm",
  packages: "external",
  bundle: true,
  target: "node22",
  outdir: "dist",
};
await build({ ...host, entryPoints: ["src/engine/worker.ts"] });
if (!process.argv.includes("--worker")) {
  await build({ ...host, entryPoints: ["src/index.ts"] });
  await copyFile("src/blender/convert.py", "dist/convert.py");
  const resources = "packages/sculta-blender-exporter/blender";
  await mkdir("dist/blender", { recursive: true });
  for (const file of await readdir(resources)) {
    if (file.endsWith(".py")) await copyFile(`${resources}/${file}`, `dist/blender/${file}`);
  }
  await build({
    entryPoints: ["src/client/index.tsx"],
    bundle: true,
    platform: "browser",
    format: "cjs",
    target: "es2022",
    minify: true,
    external: ["react"],
    outfile: "dist/client.js",
    banner: {
      js: `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},factory(require){const module={exports:{}};`,
    },
    footer: { js: "return module.exports;}});" },
  });
  const notices = await Promise.all(
    ["three", "zod"].map(
      async (name) => `${name}\n${await readFile(`node_modules/${name}/LICENSE`, "utf8")}`,
    ),
  );
  await writeFile(
    "dist/notices.txt",
    [
      "External dependency: sculta-3d (GPL-3.0-or-later) https://github.com/wrong-nebula/sculta",
      ...notices,
    ].join("\n\n"),
  );
}
