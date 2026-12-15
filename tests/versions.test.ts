import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { create } from "tar";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Versions } from "../src/versions/index.js";

const registry = "https://registry.npmjs.org/sculta-3d";
const name = "sculta-3d";
const version = "0.4.10";
const signal = new AbortController().signal;
const update = { action: "update" } as const;
const list = { action: "list" } as const;
const remove = { action: "remove", version } as const;
let temp: string;
let root: string;
let manager: Versions;
let archive: Buffer;

async function pack(extra: object = {}, link = false) {
  const pkg = { name, version, type: "module", main: "./lib/index.mjs", ...extra };
  const files = ["package.json", "LICENSE", "wasm/sculta.wasm", "lib/edge.mjs", "lib/index.mjs"];
  await writeFile(join(temp, "package.json"), JSON.stringify(pkg));
  if (link) {
    await symlink("package.json", join(temp, "alias"));
    files.push("alias");
  }
  return create({ cwd: temp, gzip: true, prefix: "package", portable: true }, files).concat();
}
function release(v: string) {
  const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
  return { name, version: v, dist: { tarball: `${registry}/-/sculta-3d-${v}.tgz`, integrity } };
}
function serve(dist = release(version).dist) {
  const versions = Object.fromEntries(
    ["0.4.8", "0.5.0", "0.4.5", "0.4.11-beta.0", version].map((v) => [v, release(v)]),
  );
  versions[version] = { name, version, dist };
  vi.stubGlobal("fetch", async (req: Request) => {
    if (req.redirect !== "error") return new Response(null, { status: 403 });
    if (req.url === registry) return Response.json({ name, versions });
    if (req.url === release(version).dist.tarball) return new Response(Uint8Array.from(archive));
    return new Response(null, { status: 404 });
  });
}
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "sculta-fixture-"));
  root = join(temp, "private");
  manager = new Versions(root, async () => {});
  await mkdir(join(temp, "lib"));
  await mkdir(join(temp, "wasm"));
  for (const path of ["lib/index.mjs", "lib/edge.mjs", "wasm/sculta.wasm", "LICENSE"])
    await writeFile(join(temp, path), "fixture");
  archive = await pack();
  serve();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(temp, { recursive: true, force: true });
});

it("discovers only compatible stable releases in descending numeric order without installing", async () => {
  await expect(manager.perform({ action: "check" }, signal)).resolves.toMatchObject({
    installed: ["0.4.7"],
    available: [version, "0.4.8"],
  });
});
it("publishes latest and persists the selection", async () => {
  await manager.perform(update, signal);
  await expect(new Versions(root, async () => {}).resolve()).resolves.toMatchObject({ version });
});
it("serializes conflicting switch and remove across host callers", async () => {
  await manager.perform({ action: "install", version }, signal);
  const other = new Versions(root, async () => {});
  const results = await Promise.allSettled([
    manager.perform({ action: "switch", version }, signal),
    other.perform(remove, signal),
  ]);
  expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
});
it("blocks removal until the last pin is released", async () => {
  await manager.perform({ action: "install", version }, signal);
  manager.pin("a", version);
  manager.pin("b", version);
  manager.pin("a", undefined);
  await expect(manager.perform(remove, signal)).rejects.toThrow(/in use/);
});
it("removes an idle version and refuses to replay it using the baseline", async () => {
  await manager.perform({ action: "install", version }, signal);
  manager.pin("a", version);
  manager.pin("a", undefined);
  await manager.perform(remove, signal);
  await expect(manager.resolve(version)).rejects.toThrow(version);
});
it("protects the baseline even when it is idle", async () => {
  await manager.perform(update, signal);
  await expect(manager.perform({ ...remove, version: "0.4.7" }, signal)).rejects.toThrow(/protected/);
});
it("detects tampering before offline use", async () => {
  const { current } = await manager.perform(update, signal);
  await writeFile(join(root, current, "lib/edge.mjs"), "changed");
  await expect(manager.resolve()).rejects.toThrow(/damaged/);
});
it("ignores symbolic links impersonating versions", async () => {
  await mkdir(root);
  await symlink(temp, join(root, version));
  await expect(manager.perform(remove, signal)).rejects.toThrow(/not installed/);
});
it("refuses to remove an unrelated directory named after a release", async () => {
  await mkdir(join(root, version), { recursive: true });
  await expect(manager.perform(remove, signal)).rejects.toThrow(/not installed/);
});
it("keeps the prior selection on interrupted probe and cleans the stage", async () => {
  const controller = new AbortController();
  const interrupted = new Versions(root, async () => controller.abort());
  await expect(interrupted.perform(update, controller.signal)).rejects.toThrow(/cancelled/);
  expect(await readdir(root)).toEqual([]);
});
it("does not expose failed compatibility probes or private paths", async () => {
  const incompatible = new Versions(root, async () => {
    throw new TypeError(temp);
  });
  await expect(incompatible.perform(update, signal)).rejects.toThrow(/compatibility/);
  await expect(manager.perform(list, signal)).resolves.toMatchObject({
    current: "0.4.7",
    installed: ["0.4.7"],
  });
});
it("rejects offline access without disclosing connection details", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError(temp)));
  await expect(manager.perform(update, signal)).rejects.toThrow(/connection/);
});
it("rejects an alternate source", async () => {
  serve({ ...release(version).dist, tarball: "https://example.org/sculta.tgz" });
  await expect(manager.perform(update, signal)).rejects.toThrow(/source/);
});
it("rejects incorrect SHA-512 metadata", async () => {
  serve({ ...release(version).dist, integrity: `sha512-${"a".repeat(86)}==` });
  await expect(manager.perform(update, signal)).rejects.toThrow(/SHA-512/);
});
it("rejects symbolic links even outside the runtime files", async () => {
  archive = await pack({}, true);
  serve();
  await expect(manager.perform(update, signal)).rejects.toThrow(/Unsafe/);
});
it.each([{ name: "other" }, { version: "0.4.9" }, { dependencies: { unexpected: "1" } }])(
  "rejects mismatched manifest %o",
  async (extra) => {
    archive = await pack(extra);
    serve();
    await expect(manager.perform(update, signal)).rejects.toThrow(/Invalid/);
  },
);
it("limits inflated data independently of download size", async () => {
  archive = gzipSync(Buffer.alloc(13 * 1024 * 1024));
  serve();
  await expect(manager.perform(update, signal)).rejects.toThrow(/oversized/);
});
it("limits download size before inflation", async () => {
  archive = Buffer.alloc(4 * 1024 * 1024 + 1);
  serve();
  await expect(manager.perform(update, signal)).rejects.toThrow(/size limit/);
});
it.each(["../0.4.8", "0.4.9-beta", "0.4.6+build", "0.5.0", "0.4.5", "0.4.08"])(
  "refuses non-candidate %s",
  async (version) => {
    await expect(manager.perform({ action: "install", version }, signal)).rejects.toThrow(/stable/);
  },
);
